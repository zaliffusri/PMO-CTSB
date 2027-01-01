import { useState, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { api } from '../api';
import { canAssignIssues, canChooseWorkDestination, canCreateProject, canEditHelpdeskTicket, canUserEscalateIssue, canUserResolveIssue, personIdForUser } from '../../lib/permissions.js';
import BacklogDetailModal from '../components/BacklogDetailModal';
import PageHeader from '../components/PageHeader';
import PageLoadError from '../components/PageLoadError';
import PageLoadingState from '../components/PageLoadingState';
import { levelClass } from '../utils/issueUi';
import { OPEN_ISSUE_STATUSES, isBacklogWorkDone } from '../../lib/issueWorkflow.js';
import { filterBySla, sortBySla } from '../../lib/slaFilter.js';
import { useHelpdeskData } from '../hooks/useHelpdeskData';
import { EMPTY_HELPDESK_FORM, useHelpdeskMutations } from '../hooks/useHelpdeskMutations';
import {
  HelpdeskToolbar,
  HelpdeskKpis,
  HelpdeskIssueTable,
  HelpdeskIssueDetail,
  HelpdeskEscalateModal,
  HelpdeskResolveModal,
  HelpdeskPromoteModal,
  HelpdeskCreateForm,
} from '../components/helpdesk';
import { useLocale } from '../context/LocaleContext';

export default function Issues() {
  const { user } = useAuth();
  const { t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();
  const mayAssign = canAssignIssues(user);
  const canEditFields = canEditHelpdeskTicket(user);

  const [filter, setFilter] = useState('active');
  const [levelFilter, setLevelFilter] = useState('all');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [incidentFilter, setIncidentFilter] = useState('all');
  const [clientFilter, setClientFilter] = useState('all');
  const [slaFilter, setSlaFilter] = useState('all');
  const [sortBy, setSortBy] = useState('default');
  const [searchQuery, setSearchQuery] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [backlogItem, setBacklogItem] = useState(null);

  const {
    issues,
    setIssues,
    projects,
    clients,
    people,
    loading,
    loadError,
    load,
  } = useHelpdeskData(mineOnly);

  const selectedIssueId = searchParams.get('issue') ? +searchParams.get('issue') : null;

  const openIssue = useCallback((issue) => {
    const next = new URLSearchParams(searchParams);
    next.set('issue', String(issue.id));
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const closeIssue = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.delete('issue');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const m = useHelpdeskMutations({
    setIssues,
    people,
    projects,
    clients,
    load,
    closeIssue,
  });

  const myPersonId = useMemo(() => personIdForUser(user, people), [user, people]);

  const isAssignee = useCallback(
    (issue) => myPersonId != null && issue.assignee_person_id != null && Number(issue.assignee_person_id) === Number(myPersonId),
    [myPersonId],
  );

  const canEscalate = useCallback((issue) => {
    if ((issue.helpdesk_stage || issue.support_level || 'L1') !== 'L1') return false;
    if (!OPEN_ISSUE_STATUSES.has(issue.status)) return false;
    return canUserEscalateIssue(user);
  }, [user]);

  const canResolve = useCallback((issue) => {
    if (!OPEN_ISSUE_STATUSES.has(issue.status)) return false;
    if (issue.backlog_id) return mayAssign && isBacklogWorkDone(issue.backlog_status);
    if (mayAssign || isAssignee(issue)) return true;
    const stage = issue.helpdesk_stage || issue.support_level || 'L1';
    return stage === 'L1' && canUserResolveIssue(user);
  }, [mayAssign, isAssignee, user]);

  const openBacklog = useCallback(async (backlogId) => {
    try {
      setBacklogItem(await api.backlogs.get(backlogId));
    } catch (err) {
      alert(err.message || 'Could not open backlog');
    }
  }, []);

  const refreshIssue = useCallback(async (issueId) => {
    if (!issueId) return;
    try {
      const fresh = await api.issues.get(issueId);
      setIssues((prev) => prev.map((row) => (Number(row.id) === Number(fresh.id) ? fresh : row)));
    } catch (err) {
      console.warn('refresh issue:', err.message);
    }
  }, [setIssues]);

  const selectedIssue = useMemo(
    () => issues.find((i) => Number(i.id) === selectedIssueId) || null,
    [issues, selectedIssueId],
  );

  const stats = useMemo(() => {
    const open = issues.filter((i) => OPEN_ISSUE_STATUSES.has(i.status));
    return {
      open: open.length,
      critical: open.filter((i) => i.priority === 'critical').length,
      waiting: issues.filter((i) => i.status === 'waiting_agency').length,
      resolved: issues.filter((i) => i.status === 'resolved').length,
      l1: open.filter((i) => i.helpdesk_stage === 'L1').length,
      l2: open.filter((i) => i.helpdesk_stage === 'L2').length,
      backlog: open.filter((i) => i.helpdesk_stage === 'backlog').length,
      slaBreached: issues.filter((i) => i.status !== 'closed' && i.sla_breached).length,
      csatAvg: (() => {
        const scored = issues.filter((i) => i.csat_score != null);
        if (!scored.length) return null;
        return Math.round((scored.reduce((s, i) => s + Number(i.csat_score), 0) / scored.length) * 10) / 10;
      })(),
    };
  }, [issues]);

  const visible = useMemo(() => {
    let list = issues;
    if (filter === 'active') list = list.filter((i) => i.status !== 'closed');
    else if (filter !== 'all') list = list.filter((i) => i.status === filter);
    if (levelFilter !== 'all') list = list.filter((i) => i.helpdesk_stage === levelFilter);
    if (moduleFilter !== 'all') list = list.filter((i) => (i.module_code || 'XXX') === moduleFilter);
    if (incidentFilter !== 'all') list = list.filter((i) => (i.category || 'other') === incidentFilter);
    if (clientFilter === 'none') list = list.filter((i) => i.client_id == null || i.client_id === '');
    else if (clientFilter !== 'all') list = list.filter((i) => String(i.client_id) === String(clientFilter));
    list = sortBySla(filterBySla(list, slaFilter), sortBy);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((i) => (
        String(i.ticket_no || '').toLowerCase().includes(q)
        || String(i.title || '').toLowerCase().includes(q)
        || String(i.external_ticket_ref || '').toLowerCase().includes(q)
        || String(i.pmo_ticket_no || '').toLowerCase().includes(q)
        || String(i.backlog_ref || '').toLowerCase().includes(q)
        || String(i.client_name || '').toLowerCase().includes(q)
        || String(i.help_topic || '').toLowerCase().includes(q)
        || String(i.client_pic || '').toLowerCase().includes(q)
        || String(i.project_name || '').toLowerCase().includes(q)
        || String(i.assignee_name || '').toLowerCase().includes(q)
      ));
    }
    return list;
  }, [issues, filter, levelFilter, moduleFilter, incidentFilter, clientFilter, slaFilter, sortBy, searchQuery]);

  const hasExtraFilters = levelFilter !== 'all'
    || slaFilter !== 'all'
    || sortBy !== 'default'
    || moduleFilter !== 'all'
    || incidentFilter !== 'all'
    || clientFilter !== 'all'
    || filter !== 'active'
    || searchQuery.trim() !== '';

  const resetFilters = () => {
    setFilter('active');
    setLevelFilter('all');
    setModuleFilter('all');
    setIncidentFilter('all');
    setClientFilter('all');
    setSlaFilter('all');
    setSortBy('default');
    setSearchQuery('');
  };

  if (loading) return <PageLoadingState message={t('helpdesk.loading')} />;
  if (loadError) return <PageLoadError message={loadError} onRetry={load} />;

  return (
    <div className="page-module helpdesk-page">
      <PageHeader
        eyebrow={t('eyebrow.serviceDesk')}
        title={t('page.helpdesk')}
        badge={stats.open > 0 ? t('common.openCount', { n: stats.open }) : null}
        actions={
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {user?.role === 'admin' && (
              <Link to="/settings/helpdesk" className="btn btn-secondary">SLA settings</Link>
            )}
            {mayAssign && (
              <button type="button" className="btn btn-secondary" onClick={m.runImportEticket} disabled={m.importing || m.saving}>
                {m.importing ? t('action.importing') : t('action.importCsv')}
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => m.setShowForm(true)}>
              {t('action.logTicket')}
            </button>
          </div>
        }
      />

      <div className="helpdesk-workflow-banner card section-card" role="note">
        <p>
          <strong>{t('helpdesk.flow')}</strong>{' '}
          <span className={levelClass('L1')}>{t('helpdesk.l1')}</span>
          {' → '}
          <span className={levelClass('L2')}>{t('helpdesk.l2')}</span>
          {' → '}
          <span className={levelClass('backlog')}>{t('helpdesk.backlog')}</span>
          . {t('helpdesk.flowHint')}
          {' '}
          {t('helpdesk.osticketHint')}
          {' '}
          {t('helpdesk.clickHint')}
        </p>
      </div>

      <HelpdeskKpis stats={stats} onShowResolved={() => setFilter('resolved')} />

      <HelpdeskToolbar
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        filter={filter}
        onFilterChange={setFilter}
        levelFilter={levelFilter}
        onLevelFilterChange={setLevelFilter}
        moduleFilter={moduleFilter}
        onModuleFilterChange={setModuleFilter}
        incidentFilter={incidentFilter}
        onIncidentFilterChange={setIncidentFilter}
        clientFilter={clientFilter}
        onClientFilterChange={setClientFilter}
        clients={clients}
        slaFilter={slaFilter}
        onSlaFilterChange={setSlaFilter}
        sortBy={sortBy}
        onSortChange={setSortBy}
        mineOnly={mineOnly}
        onMineOnlyChange={setMineOnly}
        hasExtraFilters={hasExtraFilters}
        onResetFilters={resetFilters}
        visibleCount={visible.length}
        totalCount={issues.length}
      />

      <HelpdeskIssueTable
        visible={visible}
        issuesLength={issues.length}
        selectedIssueId={selectedIssueId}
        onOpenIssue={openIssue}
        onShowForm={() => m.setShowForm(true)}
        sortBy={sortBy}
        onSortChange={setSortBy}
      />

      {selectedIssue && !backlogItem && (
        <HelpdeskIssueDetail
          key={selectedIssue.id}
          issue={selectedIssue}
          projects={projects}
          clients={clients}
          people={people}
          mayAssign={mayAssign}
          canEditFields={canEditFields}
          canUpdateStatus={canEditFields || isAssignee(selectedIssue)}
          onOpenBacklog={openBacklog}
          saving={m.saving}
          onClose={closeIssue}
          onPatchIssue={m.patchIssue}
          onOpenResolve={m.openResolve}
          onOpenEscalate={m.openEscalate}
          onPromoteToBacklog={m.promoteToBacklog}
          onDeleteIssue={m.deleteIssue}
          canResolve={canResolve}
          canEscalate={canEscalate}
          canChooseDestination={canChooseWorkDestination(user)}
        />
      )}

      {backlogItem && (
        <BacklogDetailModal
          item={backlogItem}
          people={people}
          user={user}
          canManage={canCreateProject(user)}
          onClose={() => setBacklogItem(null)}
          onUpdated={(updated) => {
            setBacklogItem(updated);
            refreshIssue(updated.issue_id);
          }}
          onDeleted={() => {
            const issueId = backlogItem.issue_id;
            setBacklogItem(null);
            refreshIssue(issueId);
          }}
        />
      )}

      {m.escalateIssue && (
        <HelpdeskEscalateModal
          issue={m.escalateIssue}
          people={people}
          assignee={m.escalateAssignee}
          onAssigneeChange={m.setEscalateAssignee}
          note={m.escalateNote}
          onNoteChange={m.setEscalateNote}
          saving={m.saving}
          onCancel={() => m.setEscalateIssue(null)}
          onSubmit={m.confirmEscalate}
        />
      )}

      {m.resolveIssue && (
        <HelpdeskResolveModal
          issue={m.resolveIssue}
          method={m.resolveMethod}
          onMethodChange={m.setResolveMethod}
          notes={m.resolveNotes}
          onNotesChange={m.setResolveNotes}
          action={m.resolveAction}
          onActionChange={m.setResolveAction}
          saving={m.saving}
          onCancel={() => m.setResolveIssue(null)}
          onSubmit={m.confirmResolve}
        />
      )}

      {m.promoteIssue && (
        <HelpdeskPromoteModal
          issue={m.promoteIssue}
          projects={projects}
          people={people}
          projectId={m.promoteProjectId}
          onProjectIdChange={m.setPromoteProjectId}
          assignee={m.promoteAssignee}
          onAssigneeChange={m.setPromoteAssignee}
          destination={m.promoteDestination}
          onDestinationChange={m.setPromoteDestination}
          canChooseDestination={canChooseWorkDestination(user)}
          saving={m.saving}
          onCancel={() => m.setPromoteIssue(null)}
          onSubmit={m.confirmPromote}
        />
      )}

      {m.showForm && (
        <HelpdeskCreateForm
          form={m.form}
          onFormChange={m.setForm}
          projects={projects}
          clients={clients}
          people={people}
          mayAssign={canEditFields}
          saving={m.saving}
          onCancel={() => {
            m.setShowForm(false);
            m.setForm(EMPTY_HELPDESK_FORM);
          }}
          onSubmit={m.submitCreate}
        />
      )}
    </div>
  );
}
