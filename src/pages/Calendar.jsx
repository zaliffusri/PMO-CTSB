import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { inputStyle } from '../styles/commonStyles';
import ScheduleEmailModal from '../components/ScheduleEmailModal';
import {
  CalendarActivityDetailSheet,
  CalendarActivityForm,
  CalendarCancelModal,
  CalendarDayActivitiesSheet,
  CalendarHeader,
  CalendarMonthGrid,
} from '../components/calendar';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { prepareAttachmentUpload } from '../lib/attachmentUpload.js';
import { useCalendarActivities } from '../hooks/useCalendarActivities';
import { activityLogicalGroupKey } from '../../lib/activityLogicalGroup.js';
import { canEditCalendarUser, normalizeRole, PMO_ROLES } from '../../lib/permissions.js';
import { activityIncludesPerson, calendarPersonIdForUser, defaultCalendarPersonFilter } from '../../lib/calendarPersonFilter.js';
import {
  DEFAULT_ACTIVITY_SITE_LOCATIONS,
  composeLocation,
  resolveLocationForForm,
} from '../constants/activityLocations';
import {
  ACTIVITY_TYPE_OPTIONS,
  MONTH_NAMES,
  activityCoveredDaysInMonth,
  activityCssClass,
  escapeHtml,
  firstNonEmpty,
  formatActivityDisplayTitle,
  getCalendarGrid,
  getMonthRange,
  groupActivitiesForCalendar,
  isActivityOnDate,
  mergeValidImportPreviewRows,
  parseImportedReportFile,
  parseReportDateValue,
  rememberCancelledActivityKey,
  toApiDateTimeValue,
  toDatetimeLocalValue,
} from '../utils/calendarUtils.js';

function teamsCalendarNote(result) {
  const t = result?.teams_calendar;
  if (!t || t.skipped) return '';
  if (t.timed_out) return ' Teams calendar sync is still running.';
  if (t.failed > 0) return ` Teams calendar sync had ${t.failed} failure(s).`;
  if (t.action === 'delete' && t.synced > 0) return ` Outlook / Teams meeting removed for ${t.synced} mailbox(es).`;
  if (t.synced > 0) return ` Outlook / Teams calendar updated for ${t.synced} mailbox(es).`;
  return '';
}

export default function Calendar() {
  const today = new Date();
  const [searchParams, setSearchParams] = useSearchParams();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [people, setPeople] = useState([]);
  const [projects, setProjects] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [activitySites, setActivitySites] = useState(DEFAULT_ACTIVITY_SITE_LOCATIONS);
  const [form, setForm] = useState({
    person_ids: [],
    external_attendees: '',
    project_id: '',
    type: 'meeting',
    title: '',
    description: '',
    locationPreset: '',
    locationOther: '',
    start_at: '',
    end_at: '',
    notify_scope: 'all',
  });
  const [personSearch, setPersonSearch] = useState('');
  const [editingActivityId, setEditingActivityId] = useState(null);
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const clearPendingPhotos = useCallback(() => {
    setPendingPhotos((prev) => {
      prev.forEach((item) => { if (item.url) URL.revokeObjectURL(item.url); });
      return [];
    });
  }, []);
  const { user } = useAuth();
  const [detailActivityId, setDetailActivityId] = useState(null);
  const [pendingOpenActivityId, setPendingOpenActivityId] = useState(null);
  /** Target month for notification deep-link so we don't clear pending before month load. */
  const pendingOpenMonthRef = useRef(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [showReport, setShowReport] = useState(false);
  const [showScheduleEmail, setShowScheduleEmail] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const importPreviewHasSheetColumn = useMemo(
    () => Boolean(importPreview?.rows?.some((r) => r.source_sheet)),
    [importPreview],
  );
  const canEditCalendar = canEditCalendarUser(user);
  const canSyncRoster = Boolean(
    user && (normalizeRole(user.role) === 'admin' || PMO_ROLES.has(normalizeRole(user.role))),
  );

  const loadPeopleRoster = useCallback(async ({ syncIfEmpty = false } = {}) => {
    let roster = await api.people.list({ linked_only: '1' });
    if (
      syncIfEmpty
      && canSyncRoster
      && Array.isArray(roster)
      && roster.length === 0
    ) {
      try {
        await api.people.syncFromUsers();
        roster = await api.people.list({ linked_only: '1' });
      } catch (syncErr) {
        console.warn('Calendar people sync skipped', syncErr?.message || syncErr);
      }
    }
    roster = Array.isArray(roster) ? roster : [];
    if (calendarPersonIdForUser(user, roster) == null) {
      try {
        const allPeople = await api.people.list();
        const mineId = calendarPersonIdForUser(user, Array.isArray(allPeople) ? allPeople : []);
        const mine = (Array.isArray(allPeople) ? allPeople : []).find((p) => Number(p.id) === Number(mineId));
        if (mine && !roster.some((p) => Number(p.id) === Number(mine.id))) {
          roster = [...roster, mine];
        }
      } catch (lookupErr) {
        console.warn('Calendar self roster lookup skipped', lookupErr?.message || lookupErr);
      }
    }
    return roster;
  }, [canSyncRoster, user]);

  /** Day of month (1–31) when the "all activities for this day" sheet is open. */
  const [dayListDay, setDayListDay] = useState(null);
  const [typeFilter, setTypeFilter] = useState('all');
  /** null until roster is ready; '' = all people; otherwise people.id of an assignee who joined. */
  const [personFilter, setPersonFilter] = useState(null);
  const [rosterReady, setRosterReady] = useState(false);
  const personFilterInitialized = useRef(false);
  const { pending: mutating, run: runMutation } = useSubmitLock();

  const { rangeStartIso, rangeEndExclusiveIso } = useMemo(() => getMonthRange(year, month), [year, month]);
  const { activities, setActivities, loading, loadActivities } = useCalendarActivities(rangeStartIso, rangeEndExclusiveIso);
  const scheduleEmailRange = useMemo(() => {
    const pad = (n) => String(n).padStart(2, '0');
    const lastDay = new Date(year, month, 0).getDate();
    return {
      from: `${year}-${pad(month)}-01`,
      to: `${year}-${pad(month)}-${pad(lastDay)}`,
      label: `${MONTH_NAMES[month - 1]} ${year}`,
    };
  }, [year, month]);
  const grid = useMemo(() => getCalendarGrid(year, month), [year, month]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [roster, pr] = await Promise.all([
          loadPeopleRoster({ syncIfEmpty: true }),
          api.projects.list(),
        ]);
        if (!cancelled) {
          setPeople(roster);
          setProjects(Array.isArray(pr) ? pr : []);
          setRosterReady(true);
        }
      } catch (e) {
        console.error(e);
        if (!cancelled) setRosterReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadPeopleRoster]);

  useEffect(() => {
    if (!showForm) return undefined;
    let cancelled = false;
    api.settings
      .get()
      .then((s) => {
        if (cancelled) return;
        const list = Array.isArray(s.activity_locations) && s.activity_locations.length > 0
          ? s.activity_locations.map((x) => String(x).trim()).filter(Boolean)
          : DEFAULT_ACTIVITY_SITE_LOCATIONS;
        setActivitySites(list.length ? list : DEFAULT_ACTIVITY_SITE_LOCATIONS);
      })
      .catch(() => {
        if (!cancelled) setActivitySites(DEFAULT_ACTIVITY_SITE_LOCATIONS);
      });
    return () => {
      cancelled = true;
    };
  }, [showForm]);

  useLayoutEffect(() => {
    if (!showForm || !activitySites.length) return;
    setForm((f) => {
      if (f.locationPreset) return f;
      return { ...f, locationPreset: activitySites[0], locationOther: '' };
    });
  }, [showForm, activitySites]);

  useEffect(() => {
    const anyOpen = showForm || detailActivityId != null || dayListDay != null || cancelTarget != null;
    if (!anyOpen) return;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (cancelTarget != null) setCancelTarget(null);
      else if (detailActivityId != null) setDetailActivityId(null);
      else if (dayListDay != null) setDayListDay(null);
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [showForm, detailActivityId, dayListDay, cancelTarget]);

  const groupedCalendarActivities = useMemo(() => groupActivitiesForCalendar(activities), [activities]);

  const myPersonId = useMemo(() => calendarPersonIdForUser(user, people), [user, people]);
  const defaultPersonFilter = useMemo(
    () => defaultCalendarPersonFilter(user, people),
    [user, people],
  );

  const knownRosterIds = useMemo(() => {
    const ids = new Set();
    people.forEach((p) => {
      const n = Number(p?.id);
      if (Number.isFinite(n)) ids.add(n);
    });
    groupedCalendarActivities.forEach((a) => {
      const raw = Array.isArray(a.person_ids) && a.person_ids.length
        ? a.person_ids
        : (a.person_id != null ? [a.person_id] : []);
      raw.forEach((id) => {
        const n = Number(id);
        if (Number.isFinite(n)) ids.add(n);
      });
    });
    return ids;
  }, [people, groupedCalendarActivities]);

  const activityMatchesPerson = useCallback(
    (activity, personId) => activityIncludesPerson(activity, personId, people, knownRosterIds),
    [people, knownRosterIds],
  );

  const projectFilterId = useMemo(() => {
    const raw = searchParams.get('project') || searchParams.get('project_id') || '';
    return String(raw).trim();
  }, [searchParams]);

  const projectFilterName = useMemo(() => {
    if (!projectFilterId) return '';
    const match = projects.find((p) => String(p.id) === String(projectFilterId));
    return match?.name || `Project #${projectFilterId}`;
  }, [projectFilterId, projects]);

  const projectFilteredActivities = useMemo(() => {
    if (!projectFilterId) return groupedCalendarActivities;
    return groupedCalendarActivities.filter(
      (a) => a.project_id != null && String(a.project_id) === String(projectFilterId),
    );
  }, [groupedCalendarActivities, projectFilterId]);

  const personFilteredActivities = useMemo(() => {
    if (personFilter == null) return [];
    if (!personFilter) return projectFilteredActivities;
    return projectFilteredActivities.filter((a) => activityMatchesPerson(a, personFilter));
  }, [projectFilteredActivities, personFilter, activityMatchesPerson]);

  const filteredCalendarActivities = useMemo(() => {
    if (typeFilter === 'all') return personFilteredActivities;
    return personFilteredActivities.filter((a) => {
      const css = activityCssClass(a.type);
      return a.type === typeFilter || css === typeFilter;
    });
  }, [personFilteredActivities, typeFilter]);

  const clearProjectFilter = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('project');
      next.delete('project_id');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const personFilterOptions = useMemo(() => {
    const byId = new Map();
    people.forEach((p) => {
      if (p?.id == null) return;
      byId.set(Number(p.id), p);
    });
    // Also surface assignees present this month even if not in current roster snapshot.
    projectFilteredActivities.forEach((a) => {
      const ids = Array.isArray(a.person_ids) && a.person_ids.length
        ? a.person_ids
        : (a.person_id != null ? [a.person_id] : []);
      const names = String(a.person_name || '')
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
      ids.forEach((id, idx) => {
        const n = Number(id);
        if (!Number.isFinite(n) || byId.has(n)) return;
        byId.set(n, { id: n, name: names[idx] || names[0] || `Person #${n}` });
      });
    });
    return [...byId.values()].sort((a, b) => {
      if (myPersonId != null) {
        if (Number(a.id) === Number(myPersonId)) return -1;
        if (Number(b.id) === Number(myPersonId)) return 1;
      }
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }, [people, projectFilteredActivities, myPersonId]);

  const selectedPersonLabel = useMemo(() => {
    if (!personFilter) return '';
    const match = personFilterOptions.find((p) => String(p.id) === String(personFilter));
    return match?.name || 'selected person';
  }, [personFilter, personFilterOptions]);

  const monthStats = useMemo(() => {
    const statsSource = personFilteredActivities;
    const total = statsSource.length;
    let daysWithEvents = 0;
    const typeCounts = {};
    statsSource.forEach((a) => {
      typeCounts[a.type] = (typeCounts[a.type] || 0) + 1;
    });
    for (let d = 1; d <= 31; d++) {
      if (statsSource.some((a) => isActivityOnDate(a, year, month, d))) daysWithEvents += 1;
    }
    const topEntry = Object.entries(typeCounts).sort((x, y) => y[1] - x[1])[0];
    return {
      total,
      daysWithEvents,
      topType: topEntry ? { type: topEntry[0], count: topEntry[1] } : null,
    };
  }, [personFilteredActivities, year, month]);

  useEffect(() => {
    if (detailActivityId == null) return;
    // Keep detail open while a notification deep-link is still resolving.
    if (pendingOpenActivityId != null) return;
    if (!activities.some((x) => Number(x.id) === Number(detailActivityId))) {
      setDetailActivityId(null);
    }
  }, [activities, detailActivityId, pendingOpenActivityId]);

  // Deep-link from notifications: /calendar?activity=<id>
  useEffect(() => {
    const raw = searchParams.get('activity');
    if (!raw) return undefined;
    const aid = Number(raw);
    if (!Number.isFinite(aid)) return undefined;
    let cancelled = false;
    (async () => {
      try {
        let row = activities.find((a) => Number(a.id) === aid);
        if (!row) {
          try {
            row = await api.activities.get(aid);
          } catch {
            row = null;
          }
        }
        if (cancelled) return;
        if (!row) {
          pendingOpenMonthRef.current = null;
          setPendingOpenActivityId(null);
          setSearchParams((prev) => {
            if (!prev.has('activity')) return prev;
            const next = new URLSearchParams(prev);
            next.delete('activity');
            return next;
          }, { replace: true });
          return;
        }
        const d = new Date(row.start_at);
        if (Number.isFinite(d.getTime())) {
          const y = d.getFullYear();
          const m = d.getMonth() + 1;
          pendingOpenMonthRef.current = { year: y, month: m };
          setYear(y);
          setMonth(m);
        } else {
          pendingOpenMonthRef.current = { year, month };
        }
        setTypeFilter('all');
        personFilterInitialized.current = true;
        setPersonFilter('');
        setDayListDay(null);
        setPendingOpenActivityId(aid);
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) {
          setSearchParams((prev) => {
            if (!prev.has('activity')) return prev;
            const next = new URLSearchParams(prev);
            next.delete('activity');
            return next;
          }, { replace: true });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Only react to the query param itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams.get('activity')]);

  useEffect(() => {
    if (pendingOpenActivityId == null || loading) return;
    const target = pendingOpenMonthRef.current;
    if (target && (year !== target.year || month !== target.month)) return;

    const raw = activities.find((a) => Number(a.id) === Number(pendingOpenActivityId));
    if (!raw) {
      // Target month loaded and activity is gone (cancelled / missing).
      setPendingOpenActivityId(null);
      pendingOpenMonthRef.current = null;
      return;
    }
    const key = activityLogicalGroupKey(raw);
    const grouped = groupedCalendarActivities.find((a) => activityLogicalGroupKey(a) === key);
    if (grouped) {
      setDetailActivityId(Number(grouped.id));
      setPendingOpenActivityId(null);
      pendingOpenMonthRef.current = null;
    }
  }, [pendingOpenActivityId, loading, activities, groupedCalendarActivities, year, month]);

  const activitiesByDay = useMemo(() => {
    const byDay = {};
    for (let d = 1; d <= 31; d++) byDay[d] = [];
    filteredCalendarActivities.forEach((a) => {
      for (let d = 1; d <= 31; d++) {
        if (isActivityOnDate(a, year, month, d)) byDay[d].push(a);
      }
    });
    for (let d = 1; d <= 31; d++) {
      byDay[d].sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
    }
    return byDay;
  }, [filteredCalendarActivities, year, month]);

  useEffect(() => {
    if (!rosterReady || personFilterInitialized.current) return;
    setPersonFilter(defaultPersonFilter);
    personFilterInitialized.current = true;
  }, [rosterReady, defaultPersonFilter]);

  useEffect(() => {
    setDayListDay(null);
    setTypeFilter('all');
    if (personFilterInitialized.current && pendingOpenActivityId == null) {
      setPersonFilter(defaultPersonFilter);
    }
    // Reset type when the visible month changes; keep deep-link person filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month]);

  const submit = async (e) => {
    e.preventDefault();
    if (!canEditCalendar) {
      alert('Calendar edit access requires PMO or admin role.');
      return;
    }
    const extTrim = String(form.external_attendees || '').trim();
    if (!form.person_ids?.length && !extTrim) {
      alert('Select at least one person with an account, or enter guest names (no login required).');
      return;
    }
    if (!form.title?.trim()) {
      alert('Enter a title for the activity.');
      return;
    }
    if (!form.start_at || !form.end_at) {
      alert('Set both start and end date/time.');
      return;
    }
    const location = composeLocation(form.locationPreset, form.locationOther);
    if (!location) {
      alert('Please select a location or enter a custom one under Others.');
      return;
    }
    try {
      await runMutation(async () => {
        let result;
        if (editingActivityId != null) {
          result = await api.activities.update(editingActivityId, {
            person_ids: form.person_ids.map((pid) => +pid),
            external_attendees: extTrim,
            project_id: form.project_id || null,
            type: form.type,
            title: form.title,
            description: form.description || null,
            location,
            start_at: toApiDateTimeValue(form.start_at),
            end_at: toApiDateTimeValue(form.end_at),
            notify_email: true,
            notify_scope: form.notify_scope === 'new' ? 'new' : 'all',
          });
        } else {
          result = await api.activities.create({
            person_ids: form.person_ids.map((pid) => +pid),
            external_attendees: extTrim,
            project_id: form.project_id || undefined,
            type: form.type,
            title: form.title,
            description: form.description || undefined,
            location,
            start_at: toApiDateTimeValue(form.start_at),
            end_at: toApiDateTimeValue(form.end_at),
            notify_email: true,
          });
        }
        const savedId = result?.id
          || result?.replaced_id
          || result?.activities?.[0]?.id
          || editingActivityId;
        if (pendingPhotos.length && savedId) {
          const failures = [];
          for (const item of pendingPhotos) {
            try {
              const prepared = await prepareAttachmentUpload(item.file);
              await api.attachments.create({
                entity_type: 'activity',
                entity_id: savedId,
                kind: 'file',
                file_name: prepared.file_name,
                mime_type: prepared.mime_type,
                data_url: prepared.data_url,
              });
            } catch (err) {
              failures.push(item.file.name);
              console.error('activity photo upload failed', err);
            }
          }
          if (failures.length) {
            alert(`Activity saved, but ${failures.length} photo(s) could not be uploaded.`);
          }
        }
        const emailNotify = result?.email_notify;
        const isEdit = editingActivityId != null;
        const inApp = Number(emailNotify?.in_app) || 0;
        const teamsNote = teamsCalendarNote(result);
        const emailed = Number(emailNotify?.sent) || 0;
        const graphSynced = Number(result?.teams_calendar?.synced) || 0;
        const emailNote = emailed > 0
          ? (graphSynced > 0
            ? ` Email sent to ${emailed} recipient(s).`
            : ` Calendar invite emailed to ${emailed} recipient(s).`)
          : (emailNotify?.smtp_configured === false ? ' No Outlook/Teams invite was sent because SMTP and a Microsoft sender mailbox are not ready.' : '');
        if (inApp > 0) {
          alert(
            isEdit
              ? `Activity updated. In-app notification sent to ${inApp} assignee(s).${emailNote}${teamsNote}`
              : `Activity saved. In-app notification sent to ${inApp} assignee(s).${emailNote}${teamsNote}`,
          );
        } else if (emailNotify?.in_app_error) {
          alert(`Activity saved, but in-app notification could not be stored: ${emailNotify.in_app_error}${emailNote}${teamsNote}`);
        } else {
          alert(`${isEdit ? 'Activity updated.' : 'Activity saved.'}${emailNote}${teamsNote}`);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('pmo:notifications-changed'));
        }
        setForm({
          person_ids: [],
          external_attendees: '',
          project_id: '',
          type: 'meeting',
          title: '',
          description: '',
          locationPreset: activitySites[0] || '',
          locationOther: '',
          start_at: '',
          end_at: '',
          notify_scope: 'all',
        });
        setPersonSearch('');
        clearPendingPhotos();
        setShowForm(false);
        setEditingActivityId(null);
        loadActivities(rangeStartIso, rangeEndExclusiveIso);
      });
    } catch (err) {
      const message = String(err?.message || err || '').trim()
        || 'Failed to save activity. Check your connection and try again.';
      alert(message);
    }
  };

  const filteredPeople = people.filter((p) => {
    const q = personSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(p.name || '').toLowerCase().includes(q)
      || String(p.email || '').toLowerCase().includes(q)
    );
  });

  /** Map stored activity person_id (people.id or legacy users_app.id) → people.id for the form. */
  const toRosterPersonId = (storedId) => {
    if (storedId == null || storedId === '') return null;
    const n = Number(storedId);
    if (!Number.isFinite(n)) return null;
    if (people.some((p) => Number(p.id) === n)) return String(n);
    const byUser = people.find((p) => Number(p.user_id) === n);
    return byUser?.id != null ? String(byUser.id) : null;
  };

  const togglePerson = (id) => {
    const sid = String(id);
    setForm((f) => ({
      ...f,
      person_ids: f.person_ids.includes(sid) ? f.person_ids.filter((x) => x !== sid) : [...f.person_ids, sid],
    }));
  };

  const prevMonth = () => { if (month === 1) { setMonth(12); setYear(y => y - 1); } else setMonth(m => m - 1); };
  const nextMonth = () => { if (month === 12) { setMonth(1); setYear(y => y + 1); } else setMonth(m => m + 1); };
  const goToToday = () => { const d = new Date(); setYear(d.getFullYear()); setMonth(d.getMonth() + 1); };
  const isToday = (d) => d !== null && year === today.getFullYear() && month === today.getMonth() + 1 && d === today.getDate();

  const toggleActivityDetail = (id) => {
    setDayListDay(null);
    setDetailActivityId((prev) => (prev === id ? null : id));
  };

  const openCreateForm = () => {
    if (!canEditCalendar) return;
    setEditingActivityId(null);
    setForm((f) => ({
      ...f,
      person_ids: [],
      external_attendees: '',
      project_id: projectFilterId || '',
      type: 'meeting',
      title: '',
      description: '',
      locationPreset: activitySites[0] || f.locationPreset || '',
      locationOther: '',
      start_at: '',
      end_at: '',
      notify_scope: 'all',
    }));
    setPersonSearch('');
    clearPendingPhotos();
    setShowForm(true);
    loadPeopleRoster({ syncIfEmpty: true })
      .then(setPeople)
      .catch((e) => console.error(e));
  };

  const openCreateForDay = (day) => {
    if (!canEditCalendar || day == null) return;
    const pad = (n) => String(n).padStart(2, '0');
    const dateStr = `${year}-${pad(month)}-${pad(day)}`;
    setEditingActivityId(null);
    setForm((f) => ({
      ...f,
      person_ids: [],
      external_attendees: '',
      project_id: projectFilterId || '',
      type: 'meeting',
      title: '',
      description: '',
      locationPreset: activitySites[0] || f.locationPreset || '',
      locationOther: '',
      start_at: `${dateStr}T09:00`,
      end_at: `${dateStr}T17:00`,
      notify_scope: 'all',
    }));
    setPersonSearch('');
    clearPendingPhotos();
    setShowForm(true);
    loadPeopleRoster({ syncIfEmpty: true })
      .then(setPeople)
      .catch((e) => console.error(e));
  };

  const openEditActivity = (a) => {
    if (!canEditCalendar) return;
    const rawIds = Array.isArray(a.person_ids) && a.person_ids.length
      ? a.person_ids
      : (a.person_id != null ? [a.person_id] : []);
    const personIds = [...new Set(rawIds.map(toRosterPersonId).filter(Boolean))];
    const { preset, custom } = resolveLocationForForm(a.location, activitySites);
    setForm({
      person_ids: personIds,
      external_attendees: String(a.external_attendees || '').trim(),
      project_id: a.project_id != null ? String(a.project_id) : '',
      type: a.type === 'task' ? 'outstation' : (ACTIVITY_TYPE_OPTIONS.some((x) => x.value === a.type) ? a.type : 'meeting'),
      title: a.title || '',
      description: a.description || '',
      locationPreset: preset || (activitySites[0] || ''),
      locationOther: custom,
      start_at: toDatetimeLocalValue(a.start_at),
      end_at: toDatetimeLocalValue(a.end_at),
      notify_scope: 'all',
    });
    setPersonSearch('');
    setEditingActivityId(a.id);
    clearPendingPhotos();
    setDetailActivityId(null);
    setDayListDay(null);
    setShowForm(true);
    loadPeopleRoster({ syncIfEmpty: true })
      .then(setPeople)
      .catch((e) => console.error(e));
  };

  const requestCancelActivity = (a) => {
    if (!canEditCalendar || !a?.id) return;
    setCancelTarget(a);
  };

  const confirmCancelActivity = async () => {
    const a = cancelTarget;
    if (!canEditCalendar || !a?.id) return;
    const cancelKey = activityLogicalGroupKey(a);
    setCancelTarget(null);
    await runMutation(async () => {
      try {
        const result = await api.activities.cancel(a.id, { notify_email: true });
        // Persist cancel locally so auto-reload cannot flash the activity back.
        rememberCancelledActivityKey(cancelKey);
        // Remove from UI immediately so the chip disappears even before reload finishes.
        setActivities((prev) => prev.filter((row) => activityLogicalGroupKey(row) !== cancelKey));
        const emailNotify = result?.email_notify;
        const teamsNote = teamsCalendarNote(result);
        const emailed = Number(emailNotify?.sent) || 0;
        const graphSynced = Number(result?.teams_calendar?.synced) || 0;
        const emailNote = emailed > 0
          ? (graphSynced > 0
            ? ` Cancellation emailed to ${emailed} recipient(s).`
            : ` Cancellation emailed to ${emailed} recipient(s).`)
          : (emailNotify?.smtp_configured === false ? ' The Outlook/Teams meeting was not cancelled by email because SMTP and a Microsoft sender mailbox are not ready.' : '');
        if (Number(emailNotify?.in_app) > 0) {
          alert(`Activity cancelled. In-app notification sent to ${emailNotify.in_app} assignee(s).${emailNote}${teamsNote}`);
        } else {
          alert(`Activity cancelled.${emailNote}${teamsNote}`);
        }
        setDetailActivityId(null);
        setDayListDay(null);
        if (editingActivityId === a.id) {
          setShowForm(false);
          setEditingActivityId(null);
        }
        await loadActivities(rangeStartIso, rangeEndExclusiveIso);
      } catch (err) {
        alert(err.message);
        await loadActivities(rangeStartIso, rangeEndExclusiveIso);
      }
    });
  };

  const detailActivity = detailActivityId != null
    ? groupedCalendarActivities.find((x) => Number(x.id) === Number(detailActivityId))
    : null;
  const dayListActivities = dayListDay != null ? (activitiesByDay[dayListDay] ?? []) : [];
  const clientByProjectId = useMemo(
    () => Object.fromEntries(projects.map((p) => [String(p.id), p.client_name || '-'])),
    [projects],
  );
  const reportRows = useMemo(() => {
    const rows = [];
    for (const a of activities) {
      const coveredDays = activityCoveredDaysInMonth(a, year, month);
      if (coveredDays.length === 0) continue;
      for (const day of coveredDays) {
        rows.push({
          sort_date: new Date(year, month - 1, day).getTime(),
          date: new Date(year, month - 1, day).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
          staff_name: [a.person_name, a.external_attendees].filter(Boolean).join(', ') || '-',
          client: a.project_id != null ? clientByProjectId[String(a.project_id)] || '-' : '-',
          title: formatActivityDisplayTitle(a) || '-',
          location: a.location || '-',
        });
      }
    }
    rows.sort((x, y) => x.sort_date - y.sort_date || x.staff_name.localeCompare(y.staff_name));
    return rows;
  }, [activities, clientByProjectId, year, month]);

  const buildImportPreview = (editableRows, fileName = 'import-file') => {
    const personByName = new Map(people.map((p) => [String(p.name || '').trim().toLowerCase(), p]));
    const personByEmail = new Map(people.map((p) => [String(p.email || '').trim().toLowerCase(), p]));
    const projectByClient = new Map();
    projects.forEach((p) => {
      const names = (p.clients || []).map((c) => c.name).filter(Boolean);
      if (names.length) {
        names.forEach((n) => projectByClient.set(String(n).trim().toLowerCase(), p));
      } else if (String(p.client_name || '').trim()) {
        String(p.client_name)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((n) => projectByClient.set(n.toLowerCase(), p));
      }
    });
    const toIso = (dateLike, hh, mm) => {
      const d = parseReportDateValue(dateLike);
      if (!d) return '';
      const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0, 0);
      return x.toISOString();
    };
    const rowsOut = [];
    editableRows.forEach((raw) => {
      const dateText = String(raw.date || '').trim();
      const staffText = String(raw.staff_name || '').trim();
      const title = String(raw.title || '').trim();
      const location = String(raw.location || '').trim();
      const client = String(raw.client || '').trim();
      const sourceSheet = String(raw.sheet || '').trim();
      const previewKey = String(raw.preview_key || '').trim() || `p-${raw.row}-${sourceSheet}`;
      const omit = Boolean(raw.omit);
      const base = {
        preview_key: previewKey,
        omit,
        row: raw.row,
        source_sheet: sourceSheet || undefined,
        date: dateText,
        staff_name: staffText,
        client: client || '-',
        title,
        location,
      };
      if (!dateText || !staffText || !title || !location) {
        rowsOut.push({ ...base, status: 'invalid', reason: 'Missing required columns (Date/Staff Name/Title/Location)' });
        return;
      }
      const startIso = toIso(dateText, 9, 0);
      const endIso = toIso(dateText, 17, 0);
      if (!startIso || !endIso) {
        rowsOut.push({ ...base, status: 'invalid', reason: `Invalid date "${dateText}"` });
        return;
      }
      const staffTokens = String(staffText).split(',').map((s) => s.trim()).filter(Boolean);
      const personIds = [];
      const resolvedNames = [];
      const guestLines = [];
      staffTokens.forEach((token) => {
        const key = token.toLowerCase();
        const pe = key.includes('@') ? personByEmail.get(key) : personByName.get(key);
        if (pe?.id != null) {
          personIds.push(Number(pe.id));
          if (pe.name) resolvedNames.push(String(pe.name));
        } else {
          guestLines.push({ token: String(token).trim(), kind: key.includes('@') ? 'email_unknown' : 'name_unknown' });
        }
      });
      const externalDisplay = guestLines.map((g) => g.token).filter(Boolean).join(', ');
      if (personIds.length === 0 && !externalDisplay) {
        rowsOut.push({ ...base, status: 'invalid', reason: `No matched team member and no usable guest text in "${staffText}"` });
        return;
      }
      const assignee_status =
        guestLines.length === 0
          ? ''
          : [
              personIds.length ? `${personIds.length} on roster` : null,
              guestLines.some((g) => g.kind === 'email_unknown') ? 'Some emails not on roster' : null,
              guestLines.some((g) => g.kind === 'name_unknown') ? 'Some names not on roster' : null,
            ].filter(Boolean).join(' · ');
      const project = projectByClient.get(String(client).trim().toLowerCase());
      const descParts = [];
      if (resolvedNames.length) descParts.push(`Imported (roster): ${[...new Set(resolvedNames)].join(', ')}`);
      if (externalDisplay) descParts.push(`Guests: ${externalDisplay}`);
      rowsOut.push({
        ...base,
        status: 'valid',
        reason: '',
        resolved_staff: [...new Set(resolvedNames)].join(', '),
        assignee_status: assignee_status || undefined,
        task: {
          person_ids: [...new Set(personIds)],
          external_attendees: externalDisplay || undefined,
          project_id: project?.id || undefined,
          type: 'meeting',
          title,
          location,
          start_at: startIso,
          end_at: endIso,
          description: descParts.length ? descParts.join(' | ') : undefined,
          import_client_name: client || '',
        },
      });
    });
    const rowsActive = rowsOut.filter((r) => !r.omit);
    const validCount = rowsActive.filter((x) => x.status === 'valid').length;
    const invalidCount = rowsActive.filter((x) => x.status !== 'valid').length;
    const activityCreateCount = mergeValidImportPreviewRows(rowsActive.filter((x) => x.status === 'valid')).length;
    return {
      fileName,
      rows: rowsOut,
      validCount,
      invalidCount,
      activityCreateCount,
    };
  };

  const downloadReportExcel = () => {
    const title = `Activity Report - ${MONTH_NAMES[month - 1]} ${year}`;
    const generatedAt = new Date().toLocaleString();
    const rowsHtml = reportRows.length
      ? reportRows
          .map(
            (r) => `<tr>
<td>${escapeHtml(r.date)}</td>
<td>${escapeHtml(r.staff_name)}</td>
<td>${escapeHtml(r.client)}</td>
<td>${escapeHtml(r.title)}</td>
<td>${escapeHtml(r.location)}</td>
</tr>`,
          )
          .join('')
      : '<tr><td colspan="5" style="text-align:center;color:#6b7280;">No activity for this month.</td></tr>';
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { font-family: Calibri, Arial, sans-serif; color: #111827; }
    .title { font-size: 16pt; font-weight: 700; margin-bottom: 4px; }
    .meta { font-size: 10pt; color: #4b5563; margin: 2px 0; }
    table { border-collapse: collapse; width: 100%; margin-top: 12px; }
    th, td { border: 1px solid #d1d5db; padding: 6px 8px; font-size: 10.5pt; }
    th { background: #e5e7eb; font-weight: 700; text-align: left; }
    tr:nth-child(even) td { background: #f9fafb; }
  </style>
</head>
<body>
  <div class="title">${escapeHtml(title)}</div>
  <div class="meta">Month: ${escapeHtml(MONTH_NAMES[month - 1])}</div>
  <div class="meta">Year: ${escapeHtml(year)}</div>
  <div class="meta">Generated at: ${escapeHtml(generatedAt)}</div>
  <table>
    <colgroup>
      <col style="width: 120px;" />
      <col style="width: 220px;" />
      <col style="width: 220px;" />
      <col style="width: 240px;" />
      <col style="width: 220px;" />
    </colgroup>
    <thead>
      <tr>
        <th>Date</th>
        <th>Staff Name</th>
        <th>Client</th>
        <th>Title</th>
        <th>Location</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `activity_report_${year}_${String(month).padStart(2, '0')}.xls`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const importReportExcel = async (file) => {
    if (!file) return;
    const name = String(file.name || '').toLowerCase();
    if (!(name.endsWith('.xls') || name.endsWith('.csv') || name.endsWith('.xlsx'))) {
      alert('Please import .xls, .xlsx, or .csv file.');
      return;
    }
    const rows = await parseImportedReportFile(file);
    if (rows.length === 0) {
      alert('No rows found in imported file.');
      return;
    }
    const editableRows = [];
    rows.forEach((r, idx) => {
      const dateText = firstNonEmpty(r, ['date', 'activity date', 'day', 'tarikh', 'date tarikh']);
      const staffText = firstNonEmpty(r, ['staff name', 'staff', 'person', 'assignee', 'nama staff', 'nama staf', 'nama staff staff name']);
      const title = firstNonEmpty(r, ['title', 'activity', 'tujuan', 'tujuan title']);
      const location = firstNonEmpty(r, ['location', 'tempat', 'tempat location']);
      const client = firstNonEmpty(r, ['client', 'organisasi', 'organization', 'organisasi client', 'client organisasi']);
      editableRows.push({
        row: idx + 2,
        sheet: String(r.__sheet || '').trim(),
        preview_key: `imp-${String(r.__sheet || 'default')}-${idx}`,
        date: dateText,
        staff_name: staffText,
        client: client || '-',
        title: title || '',
        location: location || '',
      });
    });
    const preview = buildImportPreview(editableRows, file.name || 'import-file');
    if (preview.validCount === 0) {
      const invalidRows = preview.rows.filter((x) => x.status !== 'valid');
      alert(
        `No valid rows to import.\n${invalidRows
          .slice(0, 6)
          .map((x) => `Row ${x.row}${x.source_sheet ? ` (${x.source_sheet})` : ''}: ${x.reason}`)
          .join('\n')}`,
      );
      return;
    }
    setImportPreview(preview);
  };

  const updateImportPreviewCell = (previewKey, field, value) => {
    setImportPreview((prev) => {
      if (!prev) return prev;
      const editableRows = prev.rows.map((r) => ({
        preview_key: r.preview_key,
        omit: r.omit,
        row: r.row,
        sheet: r.source_sheet || '',
        date: r.date,
        staff_name: r.staff_name,
        client: r.client,
        title: r.title,
        location: r.location,
      }));
      const nextRows = editableRows.map((r) => (r.preview_key === previewKey ? { ...r, [field]: value } : r));
      return buildImportPreview(nextRows, prev.fileName);
    });
  };

  const omitImportRow = (previewKey) => {
    setImportPreview((prev) => {
      if (!prev) return prev;
      const nextRows = prev.rows.map((r) => (r.preview_key === previewKey ? { ...r, omit: true } : r));
      const rowsActive = nextRows.filter((r) => !r.omit);
      const validCount = rowsActive.filter((x) => x.status === 'valid').length;
      const invalidCount = rowsActive.filter((x) => x.status !== 'valid').length;
      const activityCreateCount = mergeValidImportPreviewRows(rowsActive.filter((x) => x.status === 'valid')).length;
      return { ...prev, rows: nextRows, validCount, invalidCount, activityCreateCount };
    });
  };

  const restoreImportRow = (previewKey) => {
    setImportPreview((prev) => {
      if (!prev) return prev;
      const nextRows = prev.rows.map((r) => (r.preview_key === previewKey ? { ...r, omit: false } : r));
      const rowsActive = nextRows.filter((r) => !r.omit);
      const validCount = rowsActive.filter((x) => x.status === 'valid').length;
      const invalidCount = rowsActive.filter((x) => x.status !== 'valid').length;
      const activityCreateCount = mergeValidImportPreviewRows(rowsActive.filter((x) => x.status === 'valid')).length;
      return { ...prev, rows: nextRows, validCount, invalidCount, activityCreateCount };
    });
  };

  const confirmImportPreview = async () => {
    if (!importPreview) return;
    const validRows = importPreview.rows.filter((x) => x.status === 'valid' && !x.omit);
    const mergedValid = mergeValidImportPreviewRows(validRows);
    const tasks = mergedValid.map((x) => x.task).filter(Boolean);
    if (tasks.length === 0) {
      alert('No valid rows to import.');
      return;
    }

    const syncImportedLocations = async () => {
      const incoming = [...new Set(tasks.map((t) => String(t.location || '').trim()).filter(Boolean))];
      if (incoming.length === 0) return { added: 0, names: [] };
      try {
        const settings = await api.settings.get();
        const existing = Array.isArray(settings?.activity_locations) && settings.activity_locations.length > 0
          ? settings.activity_locations.map((x) => String(x).trim()).filter(Boolean)
          : [...DEFAULT_ACTIVITY_SITE_LOCATIONS];
        const existingSet = new Set(existing.map((x) => x.toLowerCase()));
        const toAdd = incoming.filter((loc) => !existingSet.has(loc.toLowerCase()));
        if (toAdd.length === 0) return { added: 0, names: [] };
        const nextLocations = [...existing, ...toAdd];
        const nextMileage = settings?.mileage_from_office_km && typeof settings.mileage_from_office_km === 'object'
          ? { ...settings.mileage_from_office_km }
          : {};
        toAdd.forEach((loc) => {
          if (nextMileage[loc] === undefined || nextMileage[loc] === null || nextMileage[loc] === '') {
            nextMileage[loc] = 0;
          }
        });
        const saved = await api.settings.update({
          activity_locations: nextLocations,
          mileage_from_office_km: nextMileage,
        });
        const finalList = Array.isArray(saved?.activity_locations) && saved.activity_locations.length > 0
          ? saved.activity_locations.map((x) => String(x).trim()).filter(Boolean)
          : nextLocations;
        setActivitySites(finalList.length ? finalList : DEFAULT_ACTIVITY_SITE_LOCATIONS);
        return { added: toAdd.length, names: toAdd };
      } catch (e) {
        console.warn('import: could not sync new locations to settings', e?.message || e);
        return { added: 0, names: [], failed: true };
      }
    };

    const syncImportedClients = async () => {
      const incoming = [
        ...new Set(
          tasks
            .map((t) => String(t.import_client_name || '').trim())
            .filter((x) => x !== '' && x !== '-'),
        ),
      ];
      if (incoming.length === 0) return { added: 0, names: [] };
      try {
        const existingClients = await api.clients.list();
        const existingSet = new Set(
          (Array.isArray(existingClients) ? existingClients : [])
            .map((c) => String(c?.name || '').trim().toLowerCase())
            .filter(Boolean),
        );
        const toAdd = incoming.filter((name) => !existingSet.has(name.toLowerCase()));
        for (const name of toAdd) {
          // eslint-disable-next-line no-await-in-loop
          await api.clients.create({ name });
        }
        return { added: toAdd.length, names: toAdd };
      } catch (e) {
        console.warn('import: could not sync new clients', e?.message || e);
        return { added: 0, names: [], failed: true };
      }
    };

    setImporting(true);
    try {
      const locationSync = await syncImportedLocations();
      const clientSync = await syncImportedClients();
      await runMutation(async () => {
        for (const body of tasks) {
          const { import_client_name: _clientName, ...payload } = body;
          // sequential by design: keeps API pressure low and easy to track failures
          // eslint-disable-next-line no-await-in-loop
          await api.activities.create(payload);
        }
      });
      await loadActivities(rangeStartIso, rangeEndExclusiveIso);
      const locationMsg = locationSync.added > 0
        ? ` Added ${locationSync.added} new location(s) to Settings list.`
        : '';
      const clientMsg = clientSync.added > 0
        ? ` Added ${clientSync.added} new client(s).`
        : '';
      const mergeNote =
        validRows.length > tasks.length
          ? ` Combined ${validRows.length} valid rows that shared the same date, time window, title, location, and client.`
          : '';
      alert(
        `Imported ${tasks.length} ${tasks.length === 1 ? 'activity' : 'activities'}.${mergeNote}${importPreview.invalidCount ? ` Skipped ${importPreview.invalidCount} row(s).` : ''}${locationMsg}${clientMsg}`,
      );
      setImportPreview(null);
    } catch (e) {
      alert(e?.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="page-module calendar-page">
      <CalendarHeader
        canEditCalendar={canEditCalendar}
        importing={importing}
        mutating={mutating}
        onCreate={openCreateForm}
        onImportFile={importReportExcel}
        onOpenReport={() => setShowReport(true)}
        onOpenScheduleEmail={() => setShowScheduleEmail(true)}
        monthStats={monthStats}
        month={month}
        year={year}
      />
      {projectFilterId && (
        <div className="card section-card calendar-project-filter-banner" role="status">
          <p className="calendar-project-filter-banner__text">
            Showing activities for{' '}
            <Link to={`/projects/${projectFilterId}`} className="pmo-link-strong">
              {projectFilterName}
            </Link>
            {' '}only.
          </p>
          <div className="calendar-project-filter-banner__actions">
            <Link to={`/projects/${projectFilterId}`} className="btn btn-secondary btn-sm">
              Back to project
            </Link>
            <button type="button" className="btn btn-secondary btn-sm" onClick={clearProjectFilter}>
              Show all activities
            </button>
          </div>
        </div>
      )}
      {showScheduleEmail && (
        <ScheduleEmailModal
          open={showScheduleEmail}
          onClose={() => setShowScheduleEmail(false)}
          rangeFrom={scheduleEmailRange.from}
          rangeTo={scheduleEmailRange.to}
          periodLabel={scheduleEmailRange.label}
        />
      )}
      {showReport && (
        <div className="modal-backdrop" role="presentation">
          <div
            className="modal-dialog modal-dialog--wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-report-modal-title"
          >
            <div className="modal-dialog-header">
              <h2 id="activity-report-modal-title" className="modal-dialog-title">
                Activity report (Month: {MONTH_NAMES[month - 1]} | Year: {year})
              </h2>
              <button type="button" className="modal-dialog-close" onClick={() => setShowReport(false)} aria-label="Close dialog">
                ×
              </button>
            </div>
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ padding: '0.3rem 0.6rem', borderRadius: 999, border: '1px solid var(--border)', background: 'var(--surface-hover)', fontSize: '0.82rem' }}>
                    Rows: <strong>{reportRows.length}</strong>
                  </span>
                  <span style={{ padding: '0.3rem 0.6rem', borderRadius: 999, border: '1px solid var(--border)', background: 'var(--surface-hover)', fontSize: '0.82rem' }}>
                    Month: <strong>{MONTH_NAMES[month - 1]}</strong>
                  </span>
                  <span style={{ padding: '0.3rem 0.6rem', borderRadius: 999, border: '1px solid var(--border)', background: 'var(--surface-hover)', fontSize: '0.82rem' }}>
                    Year: <strong>{year}</strong>
                  </span>
                </div>
              </div>
              <button type="button" className="btn btn-primary" onClick={downloadReportExcel}>
                Download Excel
              </button>
            </div>
            <div style={{ maxHeight: '70vh', overflow: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', background: 'var(--surface-hover)' }}>
                    <th style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--surface-hover)', padding: '0.6rem 0.7rem', whiteSpace: 'nowrap' }}>Date</th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--surface-hover)', padding: '0.6rem 0.7rem' }}>Staff Name</th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--surface-hover)', padding: '0.6rem 0.7rem' }}>Client</th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--surface-hover)', padding: '0.6rem 0.7rem' }}>Title</th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--surface-hover)', padding: '0.6rem 0.7rem' }}>Location</th>
                  </tr>
                </thead>
                <tbody>
                  {reportRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ padding: '0.9rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                        No activity for this month.
                      </td>
                    </tr>
                  ) : (
                    reportRows.map((r, idx) => (
                      <tr
                        key={`${r.date}-${r.staff_name}-${r.title}-${idx}`}
                        style={{
                          borderBottom: '1px solid var(--border)',
                          background: idx % 2 === 0 ? 'transparent' : 'var(--surface-hover)',
                        }}
                      >
                        <td style={{ padding: '0.58rem 0.7rem', whiteSpace: 'nowrap' }}>{r.date}</td>
                        <td style={{ padding: '0.58rem 0.7rem' }}>{r.staff_name}</td>
                        <td style={{ padding: '0.58rem 0.7rem' }}>{r.client}</td>
                        <td style={{ padding: '0.58rem 0.7rem' }}>{r.title}</td>
                        <td style={{ padding: '0.58rem 0.7rem' }}>{r.location}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {importPreview && (
        <div className="modal-backdrop" role="presentation">
          <div
            className="modal-dialog"
            style={{ width: 'min(1200px, 95vw)', maxWidth: '95vw' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-import-preview-modal-title"
          >
            <div className="modal-dialog-header">
              <h2 id="activity-import-preview-modal-title" className="modal-dialog-title">
                Import preview ({importPreview.fileName})
              </h2>
              <button type="button" className="modal-dialog-close" onClick={() => setImportPreview(null)} aria-label="Close dialog" disabled={importing}>
                ×
              </button>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem', alignItems: 'center' }}>
              <span style={{ padding: '0.3rem 0.6rem', borderRadius: 999, border: '1px solid var(--border)', background: 'var(--surface-hover)', fontSize: '0.82rem' }}>
                Valid rows: <strong>{importPreview.validCount}</strong>
              </span>
              <span style={{ padding: '0.3rem 0.6rem', borderRadius: 999, border: '1px solid var(--border)', background: 'var(--surface-hover)', fontSize: '0.82rem' }}>
                Activities to create: <strong>{importPreview.activityCreateCount ?? importPreview.validCount}</strong>
              </span>
              {importPreview.validCount > (importPreview.activityCreateCount ?? importPreview.validCount) ? (
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', maxWidth: '42rem' }}>
                  Rows with the same date, title, location, and client (and same time window) are merged into one calendar activity with all staff.
                </span>
              ) : null}
              <span style={{ padding: '0.3rem 0.6rem', borderRadius: 999, border: '1px solid var(--border)', background: 'var(--surface-hover)', fontSize: '0.82rem' }}>
                Skipped: <strong>{importPreview.invalidCount}</strong>
              </span>
              {importPreview.rows.some((x) => x.omit) ? (
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Removed from import: {importPreview.rows.filter((x) => x.omit).length} (use Restore to undo)
                </span>
              ) : null}
            </div>
            <div style={{ maxHeight: '70vh', overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', background: 'var(--surface-hover)' }}>
                    <th style={{ padding: '0.55rem 0.6rem' }}>Row</th>
                    {importPreviewHasSheetColumn ? (
                      <th style={{ padding: '0.55rem 0.6rem' }}>Sheet</th>
                    ) : null}
                    <th style={{ padding: '0.55rem 0.6rem' }}>Date</th>
                    <th style={{ padding: '0.55rem 0.6rem' }}>Staff</th>
                    <th style={{ padding: '0.55rem 0.6rem' }}>Client</th>
                    <th style={{ padding: '0.55rem 0.6rem' }}>Title</th>
                    <th style={{ padding: '0.55rem 0.6rem' }}>Location</th>
                    <th style={{ padding: '0.55rem 0.6rem' }}>Status</th>
                    <th style={{ padding: '0.55rem 0.6rem' }}> </th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.rows.map((r, idx) => (
                    <tr
                      key={r.preview_key || `${r.source_sheet || ''}-${r.row}-${idx}`}
                      style={{
                        borderBottom: '1px solid var(--border)',
                        opacity: r.omit ? 0.45 : 1,
                        background: r.omit ? 'var(--surface-hover)' : undefined,
                      }}
                    >
                      <td style={{ padding: '0.55rem 0.6rem' }}>{r.row}</td>
                      {importPreviewHasSheetColumn ? (
                        <td style={{ padding: '0.55rem 0.6rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                          {r.source_sheet || '—'}
                        </td>
                      ) : null}
                      <td style={{ padding: '0.45rem 0.5rem' }}>
                        <input
                          type="text"
                          value={r.date || ''}
                          onChange={(e) => updateImportPreviewCell(r.preview_key, 'date', e.target.value)}
                          style={{ ...inputStyle, margin: 0, minWidth: 120 }}
                          disabled={importing || r.omit}
                        />
                      </td>
                      <td style={{ padding: '0.45rem 0.5rem' }}>
                        <input
                          type="text"
                          value={r.staff_name || ''}
                          onChange={(e) => updateImportPreviewCell(r.preview_key, 'staff_name', e.target.value)}
                          style={{ ...inputStyle, margin: 0, minWidth: 180 }}
                          disabled={importing || r.omit}
                        />
                        {r.resolved_staff ? <div style={{ marginTop: 4, color: 'var(--text-muted)', fontSize: '0.78rem' }}>{r.resolved_staff}</div> : null}
                      </td>
                      <td style={{ padding: '0.45rem 0.5rem' }}>
                        <input
                          type="text"
                          value={r.client || ''}
                          onChange={(e) => updateImportPreviewCell(r.preview_key, 'client', e.target.value)}
                          style={{ ...inputStyle, margin: 0, minWidth: 140 }}
                          disabled={importing || r.omit}
                        />
                      </td>
                      <td style={{ padding: '0.45rem 0.5rem' }}>
                        <input
                          type="text"
                          value={r.title || ''}
                          onChange={(e) => updateImportPreviewCell(r.preview_key, 'title', e.target.value)}
                          style={{ ...inputStyle, margin: 0, minWidth: 180 }}
                          disabled={importing || r.omit}
                        />
                      </td>
                      <td style={{ padding: '0.45rem 0.5rem' }}>
                        <input
                          type="text"
                          value={r.location || ''}
                          onChange={(e) => updateImportPreviewCell(r.preview_key, 'location', e.target.value)}
                          style={{ ...inputStyle, margin: 0, minWidth: 140 }}
                          disabled={importing || r.omit}
                        />
                      </td>
                      <td style={{ padding: '0.55rem 0.6rem', color: r.status === 'valid' ? 'var(--success)' : 'var(--danger)', verticalAlign: 'top' }}>
                        {r.omit ? (
                          <span style={{ color: 'var(--text-muted)' }}>Not imported</span>
                        ) : r.status === 'valid' ? (
                          <div>
                            <div>Ready</div>
                            {r.assignee_status ? (
                              <div style={{ marginTop: 4, fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                                {r.assignee_status}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          r.reason
                        )}
                      </td>
                      <td style={{ padding: '0.45rem 0.5rem', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                        {r.omit ? (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={importing} onClick={() => restoreImportRow(r.preview_key)}>
                            Restore
                          </button>
                        ) : (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={importing} onClick={() => omitImportRow(r.preview_key)}>
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.85rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary" onClick={confirmImportPreview} disabled={importing || importPreview.validCount === 0}>
                {importing
                  ? 'Importing…'
                  : `Confirm import (${importPreview.activityCreateCount ?? importPreview.validCount} ${(importPreview.activityCreateCount ?? importPreview.validCount) === 1 ? 'activity' : 'activities'})`}
              </button>
            </div>
          </div>
        </div>
      )}
      <CalendarActivityForm
        open={showForm}
        editingActivityId={editingActivityId}
        form={form}
        setForm={setForm}
        filteredPeople={filteredPeople}
        canSyncRoster={canSyncRoster}
        projects={projects}
        activitySites={activitySites}
        personSearch={personSearch}
        setPersonSearch={setPersonSearch}
        togglePerson={togglePerson}
        onSubmit={submit}
        onClose={() => {
          setShowForm(false);
          setEditingActivityId(null);
          clearPendingPhotos();
        }}
        mutating={mutating}
        pendingPhotos={pendingPhotos}
        onAddPendingPhotos={(files) => {
          setPendingPhotos((prev) => [
            ...prev,
            ...files.map((file) => ({
              file,
              url: file.type?.startsWith('image/') ? URL.createObjectURL(file) : null,
            })),
          ]);
        }}
        onRemovePendingPhoto={(idx) => {
          setPendingPhotos((prev) => {
            const next = [...prev];
            const [removed] = next.splice(idx, 1);
            if (removed?.url) URL.revokeObjectURL(removed.url);
            return next;
          });
        }}
      />
      <CalendarMonthGrid
        year={year}
        month={month}
        grid={grid}
        activitiesByDay={activitiesByDay}
        loading={loading}
        canEditCalendar={canEditCalendar}
        detailActivityId={detailActivityId}
        typeFilter={typeFilter}
        setTypeFilter={setTypeFilter}
        personFilter={personFilter ?? ''}
        setPersonFilter={setPersonFilter}
        personFilterOptions={personFilterOptions}
        selectedPersonLabel={selectedPersonLabel}
        defaultPersonFilter={defaultPersonFilter}
        myPersonId={myPersonId}
        groupedCalendarActivities={personFilteredActivities}
        filteredCalendarActivities={filteredCalendarActivities}
        isToday={isToday}
        today={today}
        prevMonth={prevMonth}
        nextMonth={nextMonth}
        goToToday={goToToday}
        openCreateForDay={openCreateForDay}
        toggleActivityDetail={toggleActivityDetail}
        onOpenDayList={(day) => {
          setDetailActivityId(null);
          setDayListDay(day);
        }}
      />
      {dayListDay != null && dayListActivities.length > 0 && (
        <CalendarDayActivitiesSheet
          year={year}
          month={month}
          day={dayListDay}
          activities={dayListActivities}
          onClose={() => setDayListDay(null)}
          detailActivityId={detailActivityId}
          onToggleDetail={toggleActivityDetail}
        />
      )}
      {detailActivity && (
        <CalendarActivityDetailSheet
          activity={detailActivity}
          onClose={() => setDetailActivityId(null)}
          onEdit={openEditActivity}
          onCancel={requestCancelActivity}
          actionPending={mutating}
          canEdit={canEditCalendar}
        />
      )}
      <CalendarCancelModal
        activity={cancelTarget}
        mutating={mutating}
        onConfirm={confirmCancelActivity}
        onClose={() => setCancelTarget(null)}
      />
    </div>
  );
}
