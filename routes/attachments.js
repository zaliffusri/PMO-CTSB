import { Router } from 'express';
import path from 'path';
import { store } from '../db/store.js';
import { ATTACHMENT_ENTITY_TYPES } from '../lib/attachmentConstants.js';
import {
  parseDataUrl,
  saveAttachmentFile,
  readAttachmentFile,
  deleteAttachmentFile,
} from '../lib/attachmentStorage.js';
import { canAssignIssues, canCreateProject, isHrUser } from '../lib/permissions.js';
import { canCommentOnIssue, canViewIssue } from '../lib/issueAccess.js';
import { getVisibleProjectIdSet, canAccessProject } from '../lib/projectScope.js';
import { canContributeToProject } from '../lib/projectAccess.js';
import { logProjectActivity } from '../lib/projectActivity.js';

const SCOPED_TYPES = new Set(['issue', 'task', 'project']);

async function canSeeProject(user, projectId) {
  if (isHrUser(user)) return false;
  const visible = await getVisibleProjectIdSet(store, user);
  return canAccessProject(user, projectId, visible);
}

export const attachmentsRouter = Router();

async function enrichAttachment(att) {
  const uploader = att.uploaded_by_user_id ? await store.findUserById(att.uploaded_by_user_id) : null;
  return {
    ...att,
    uploaded_by_name: uploader?.name ?? null,
    download_url: att.kind === 'file' && att.storage_path ? `/api/attachments/${att.id}/file` : null,
    open_url: att.kind === 'url' ? att.external_url : (att.storage_path ? `/api/attachments/${att.id}/file` : null),
  };
}

async function entityExists(entityType, entityId, user, { write = false } = {}) {
  const id = +entityId;
  if (entityType === 'issue') {
    const issue = await store.findIssueById(id);
    if (!(await canViewIssue(store, user, issue))) return false;
    return !write || canCommentOnIssue(user, issue, await store.listPeople());
  }
  if (entityType === 'backlog') {
    const backlogs = await store.listBacklogs();
    return backlogs.some((b) => b.id === id);
  }
  if (entityType === 'task') {
    const task = await store.findProjectTaskById(id);
    if (!task || !(await canSeeProject(user, task.project_id))) return false;
    return !write || canContributeToProject(user);
  }
  if (entityType === 'project') {
    const project = await store.findProjectById(id, { includeCover: false });
    if (!project || !(await canSeeProject(user, id))) return false;
    return !write || canCreateProject(user);
  }
  if (entityType === 'activity') {
    if (typeof store.findActivityById !== 'function') return false;
    const row = await store.findActivityById(id);
    return Boolean(row);
  }
  return false;
}

attachmentsRouter.get('/', async (req, res) => {
  const entityType = String(req.query.entity_type || '');
  const entityId = req.query.entity_id ? +req.query.entity_id : null;
  if (!ATTACHMENT_ENTITY_TYPES.has(entityType) || !entityId) {
    return res.status(400).json({ error: 'entity_type and entity_id are required' });
  }
  if (!(await entityExists(entityType, entityId, req.user))) {
    return res.status(404).json({ error: 'Entity not found' });
  }
  const list = await Promise.all(
    (await store.listAttachments(entityType, entityId)).map((att) => enrichAttachment(att)),
  );
  res.json(list);
});

attachmentsRouter.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const entityType = String(body.entity_type || '');
    const entityId = body.entity_id != null ? +body.entity_id : null;
    if (!ATTACHMENT_ENTITY_TYPES.has(entityType) || !entityId) {
      return res.status(400).json({ error: 'entity_type and entity_id are required' });
    }
    if (!(await entityExists(entityType, entityId, req.user, { write: true }))) {
      if (SCOPED_TYPES.has(entityType) && await entityExists(entityType, entityId, req.user)) {
        return res.status(403).json({ error: 'You do not have permission to add attachments here' });
      }
      return res.status(404).json({ error: 'Entity not found' });
    }

    const kind = body.kind === 'url' ? 'url' : 'file';
    let row = {
      entity_type: entityType,
      entity_id: entityId,
      kind,
      file_name: String(body.file_name || body.label || 'attachment').trim(),
      label: body.label != null ? String(body.label).trim() || null : null,
      uploaded_by_user_id: req.user.id,
    };

    if (kind === 'url') {
      const url = body.url != null ? String(body.url).trim() : '';
      if (!url) return res.status(400).json({ error: 'url is required for link attachments' });
      row = { ...row, external_url: url, mime_type: 'text/uri-list' };
    } else {
      const fileName = String(body.file_name || 'upload').trim();
      let buffer;
      let mimeType = body.mime_type || 'application/octet-stream';
      if (body.data_url) {
        const parsed = parseDataUrl(body.data_url);
        if (!parsed) return res.status(400).json({ error: 'Invalid data_url' });
        buffer = parsed.buffer;
        mimeType = parsed.mimeType || mimeType;
      } else if (body.content_base64) {
        buffer = Buffer.from(String(body.content_base64), 'base64');
      } else {
        return res.status(400).json({ error: 'data_url or content_base64 required for file upload' });
      }
      try {
        const saved = await saveAttachmentFile(entityType, entityId, fileName, buffer, mimeType);
        row = { ...row, file_name: fileName, ...saved };
      } catch (e) {
        return res.status(400).json({ error: e.message || 'Failed to save attachment file' });
      }
    }

    const id = await store.addAttachment(row);
    const att = await enrichAttachment(await store.findAttachment(id));
    await store.appendAuditLog(req.user, {
      action: 'create',
      target_type: 'attachment',
      target_id: id,
      summary: `Attached ${att.file_name} to ${entityType} #${entityId}`,
    });
    if (entityType === 'project') {
      await logProjectActivity(store, entityId, req.user, `Added document “${att.file_name}”`);
    }
    try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
    res.status(201).json(att);
  } catch (e) {
    console.error('attachments POST failed', e);
    const msg = String(e?.message || e || '');
    if (/attachments_app|schema cache|Could not find the table/i.test(msg)) {
      return res.status(503).json({
        error: msg.includes('SUPABASE_DB')
          ? msg
          : 'attachments_app table missing. Run migration 20260911150000_ensure_attachments_app.sql (or set SUPABASE_DB_URL).',
      });
    }
    res.status(500).json({ error: e?.message || 'Failed to create attachment' });
  }
});

attachmentsRouter.get('/:id/file', async (req, res) => {
  try {
    const att = await store.findAttachment(+req.params.id);
    if (!att || att.kind !== 'file' || !att.storage_path) {
      return res.status(404).json({ error: 'File not found' });
    }
    if (SCOPED_TYPES.has(att.entity_type) && !(await entityExists(att.entity_type, att.entity_id, req.user))) {
      return res.status(404).json({ error: 'File not found' });
    }
    const buffer = await readAttachmentFile(att.storage_path);
    res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(att.file_name)}"`);
    res.send(buffer);
  } catch (e) {
    console.warn('attachments GET file failed', e?.message || e);
    return res.status(404).json({ error: 'File missing on server' });
  }
});

attachmentsRouter.delete('/:id', async (req, res) => {
  const att = await store.findAttachment(+req.params.id);
  if (!att) return res.status(404).json({ error: 'Attachment not found' });

  if (SCOPED_TYPES.has(att.entity_type) && !(await entityExists(att.entity_type, att.entity_id, req.user))) {
    return res.status(404).json({ error: 'Attachment not found' });
  }
  if (att.entity_type === 'project' && !canCreateProject(req.user)) {
    return res.status(403).json({ error: 'Only PMO can remove project documents' });
  }
  const isOwner = att.uploaded_by_user_id === req.user.id;
  if (!isOwner && !canAssignIssues(req.user)) {
    return res.status(403).json({ error: 'You can only delete your own attachments' });
  }

  if (att.kind === 'file' && att.storage_path) {
    const siblings = await store.listAttachments(att.entity_type, att.entity_id);
    const stillUsed = siblings.some(
      (a) => a.id !== att.id && a.storage_path === att.storage_path,
    );
    if (!stillUsed) await deleteAttachmentFile(att.storage_path);
  }
  await store.deleteAttachment(att.id);
  await store.appendAuditLog(req.user, {
    action: 'delete',
    target_type: 'attachment',
    target_id: att.id,
    summary: `Removed attachment ${att.file_name} from ${att.entity_type} #${att.entity_id}`,
  });
  if (att.entity_type === 'project') {
    await logProjectActivity(store, att.entity_id, req.user, `Removed document “${att.file_name}”`);
  }
  try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
  res.json({ ok: true });
});
