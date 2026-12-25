'use strict';

/* Issues page (CIC Hub 1.1): private, only the author and the admin see them.
 * Loaded after store.js and shares its helpers. */

const issues = {
  list: null, // null = not loaded yet
  report: '', // text of the chosen report, already accepted by the server
};

const ISSUE_STATUS_LABEL = { new: 'Sent', in_progress: 'In progress', done: 'Done' };
const ISSUE_OTHER = '_other';
// The name the Compatibility Check gives it. Windows adds " (1)" or " - Copy" to a second copy.
const REPORT_NAME_RE = /^CIC_COMPATIBILITY_REPORT( \(\d+\)| - Copy)?\.txt$/i;

/** Sign out: nothing of this account stays in the window. */
function resetIssues() {
  issues.list = null;
  $('issuesTbody').replaceChildren();
  setGateMessage('issuesMsg', '');
  closeIssueForm();
}

async function loadIssues() {
  if (!issues.list) renderIssues('Loading...');
  try {
    issues.list = (await window.cicHub.community('issue_list')).issues || [];
    setGateMessage('issuesMsg', '');
    renderIssues();
  } catch (err) {
    setGateMessage('issuesMsg', cleanErr(err));
    if (!issues.list) renderIssues('Your issues could not be loaded.');
  }
}

function issueSubject(i) {
  if (!i.app_id) return 'Installation or something else';
  const app = findApp(i.app_id);
  return app ? appName(app) : i.app_id;
}

function renderIssues(note = '') {
  const tbody = $('issuesTbody');
  if (note || !issues.list.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="item-meta">${esc(note || 'You have not sent any issue.')}</td></tr>`;
    return;
  }
  tbody.replaceChildren(
    ...issues.list.map((i) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <div class="item-title">${esc(issueSubject(i))}</div>
          <div class="item-meta">#${Number(i.id)} · ${esc(fmtDay(i.created_at))}</div>
          <div class="comment-text">${esc(i.description)}</div>
        </td>
        <td>${esc(i.model)}, ${Number(i.year)}<div class="item-meta">${esc(i.engine)}</div></td>
        <td><span class="mono">${esc(i.software_version || 'Not readable')}</span></td>
        <td><span class="issue-status ${esc(i.status)}">${esc(ISSUE_STATUS_LABEL[i.status] || i.status)}</span>${i.status_changed_at ? `<div class="item-meta">${esc(fmtDay(i.status_changed_at))}</div>` : ''}</td>
      `;
      return tr;
    })
  );
}

/* ---------- Form ---------- */
function openIssueForm() {
  $('issueApp').innerHTML = `
    <option value="">Choose...</option>
    <option value="${ISSUE_OTHER}">Installation or something else</option>
    ${getEcosystemApps().map((a) => `<option value="${esc(a.id)}">${esc(appName(a))}</option>`).join('')}`;
  setGateMessage('issuesMsg', '');
  $('issueForm').classList.remove('hidden');
  $('btnNewIssue').classList.add('hidden');
  $('issueApp').focus();
}

function closeIssueForm() {
  $('issueForm').reset();
  $('issueForm').classList.add('hidden');
  $('btnNewIssue').classList.remove('hidden');
  setGateMessage('issueMsg', '');
  setIssueReport('', null);
}

function setIssueReport(text, facts) {
  issues.report = text;
  $('issueFacts').classList.toggle('hidden', !facts);
  $('issueFacts').innerHTML = facts
    ? [
        ['CIC software version', facts.softwareVersion],
        ['HMI build', facts.hmiBuild],
        ['Variant', facts.variant],
        ['VIN in the CIC', facts.cicVin],
        ['Result', facts.result],
      ]
        .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v || 'Not readable')}</dd>`)
        .join('')
    : '';
}

async function readIssueReport(file) {
  setGateMessage('issueMsg', '');
  setIssueReport('', null);
  try {
    if (!REPORT_NAME_RE.test(file.name)) {
      throw new Error(`"${file.name}" is not the report. Choose CIC_COMPATIBILITY_REPORT.txt from the USB stick.`);
    }
    if (file.size > 200000) throw new Error('This file is too big for a Compatibility Check report.');
    const text = await file.text();
    const { facts } = await window.cicHub.community('issue_report', { report: text });
    setIssueReport(text, facts);
  } catch (err) {
    setGateMessage('issueMsg', cleanErr(err));
  }
}

async function sendIssue() {
  const btn = $('btnSendIssue');
  btn.disabled = true;
  setGateMessage('issueMsg', '');
  try {
    // The server checks every field and says which one is missing
    const { id } = await window.cicHub.community('issue_create', {
      appId: $('issueApp').value,
      model: $('issueModel').value,
      year: $('issueYear').value,
      engine: $('issueEngine').value,
      description: $('issueText').value,
      report: issues.report,
    });
    closeIssueForm();
    await loadIssues();
    setGateMessage('issuesMsg', `Issue #${id} was sent. You can follow its status here.`, true);
  } catch (err) {
    setGateMessage('issueMsg', cleanErr(err));
  } finally {
    btn.disabled = false;
  }
}

function wireIssueEvents() {
  $('btnNewIssue').addEventListener('click', openIssueForm);
  $('btnCancelIssue').addEventListener('click', closeIssueForm);
  $('btnIssueCompat').addEventListener('click', openCompatibilityCheckModal);
  $('btnIssueReport').addEventListener('click', () => {
    $('issueReportInput').value = '';
    $('issueReportInput').click();
  });
  $('issueReportInput').addEventListener('change', (e) => {
    if (e.target.files[0]) readIssueReport(e.target.files[0]);
  });
  $('issueForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sendIssue();
  });
}
