import { validateReport } from './validation.mjs';
import { processG2 } from './processing.mjs';
import { rankCandidates } from './matching.mjs';

export function createDemoService() {
  const records = new Map();
  const settings = { paused: false, matching_enabled: false, candidate_limit: 10 };
  const settingsLog = [];
  function runPending() {
    for (const [id, record] of records) {
      if (record.validation_status !== 'valid' || !['waiting_paused','waiting_matching','validated'].includes(record.status)) continue;
      const processed = processG2(record, [...records.values()], settings);
      records.set(id, { ...record, ...processed,
        status_history: processed.status === record.status ? record.status_history :
          [...record.status_history, { status:processed.status, at:new Date().toISOString() }] });
    }
  }
  return {
    submit(report, clientRequestId) {
      if (typeof clientRequestId !== 'string' || !clientRequestId) throw new Error('Request ID required');
      if (records.has(clientRequestId)) return records.get(clientRequestId);
      const validation = validateReport(report);
      if (validation.report.contact_value && !/@(?:example\.edu|example\.com)$/i.test(validation.report.contact_value)) throw new Error('Use a fictional example.edu or example.com address in this preview');
      const base = { report_id: `DEMO-${String(records.size + 1).padStart(3, '0')}`, validation_status: validation.status, status: validation.status === 'valid' ? 'validated' : 'needs_review', reasons: validation.errors, report: validation.report, created_at: new Date().toISOString(), synthetic: true };
      const result = { ...base, ...processG2(base, [...records.values()], settings) };
      result.status_history = [{ status:result.status, at:result.created_at }];
      records.set(clientRequestId, result);
      return result;
    },
    reviewQueue() { return [...records.values()].filter(x => x.status === 'needs_review'); },
    reportQueue() { return [...records.values()].map(x => ({report_id:x.report_id,status:x.status,
      validation_status:x.validation_status,created_at:x.created_at,
      report:{report_type:x.report.report_type,item_type:x.report.item_type,description:x.report.description,
        location:x.report.location,location_details:x.report.location_details,occurred_on:x.report.occurred_on},reasons:x.reasons,
      category:x.standardized?.category || null,candidate_count:x.retrieval?.result_count || 0,
      status_history:x.status_history})); },
    reportStatus(reportId) {
      const record = [...records.values()].find(x => x.report_id === reportId);
      return record ? { report_id:record.report_id, status:record.status, candidate_count:record.retrieval?.result_count || 0 } : null;
    },
    async scorePreview(reportId) {
      if (settings.paused || !settings.matching_enabled) throw new Error('T4 analysis is paused or matching is off');
      const record = [...records.values()].find(x => x.report_id === reportId);
      if (!record || record.status !== 'awaiting_analysis') throw new Error('Report is not ready for T4 analysis');
      return { report_id:reportId, ...(await rankCandidates(record)), synthetic:true };
    },
    settings() { return { ...settings, log: [...settingsLog] }; },
    changeSetting(key, value, reason, reviewer = 'Synthetic reviewer') {
      if (!['paused','matching_enabled','candidate_limit'].includes(key)) throw new Error('Unknown setting');
      if (!String(reason || '').trim()) throw new Error('A setting change needs a reason');
      if (key === 'candidate_limit' ? !Number.isInteger(value) || value < 1 || value > 10 : typeof value !== 'boolean') throw new Error('Invalid setting value');
      settings[key] = value;
      settingsLog.push({ key, value, reason: String(reason).trim(), reviewer, at: new Date().toISOString() });
      if (!settings.paused) runPending();
      return this.settings();
    },
  };
}
