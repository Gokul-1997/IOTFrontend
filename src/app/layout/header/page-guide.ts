// The route supplies the meaning of the data. For the controls, use the
// current view so role restrictions, responsive layouts and tabs are respected.
const pages: Record<string, string> = {
  login: 'Sign in with the email and password supplied by your company. Use the eye to check what you typed. Forgot password sends a recovery link to your account email.',
  'forgot-password': 'Enter the email used to sign in. Request a reset link, then open the latest email. Check spam if it is missing. Return to sign in after choosing a password.',
  'reset-password': 'Choose a new password and enter it twice. Use the strength hints to meet the requirements, then save and sign in. Request another link if this one has expired.',
  dashboard: 'Running machines are working. Idle machines are connected but waiting. Alarm indicates a reported fault. Offline means MEXA has no recent reading. Select a status to filter the cards. Select Total to see all machines.',
  live: 'Check the latest machine state and the shift timeline. Utilization measures time running. Compare achieved parts with the target, then check the operator, job and downtime behind a shortfall.',
  factory: 'Factory 360° combines shop floor indicators. Compare machines over the same shift and date range. Follow a metric to investigate its underlying records.',
  'maintenance-dashboard': 'Health shows machine condition. Start with the machines needing attention. Check the signal and its last reading before deciding whether service is needed.',
  'periodic-maintenance': 'Schedule tracks planned service. Breakdown Count counts affected machines once, even if a machine has both a ticket and an active alarm. Open Breakdown to see which condition applies.',
  'alarm-report': 'Compare alarm frequency and duration. Open Alarms Details for the machine, code and time. An active alarm can remain on the controller after the team has marked its record resolved.',
  alarms: 'An active alarm is still reported by the machine. A cleared alarm has an end time. Resolution records a human response. Check the controller and follow site safety procedures before acting.',
  'downtime-analysis': 'See why machines stopped. Compare time lost by reason with the number of stops. A long stop can cost more time than several short stops.',
  downtime: 'Find the machine and stopped interval, then assign a reason. Check the start and end times so you classify the intended interval.',
  'operator-performance': 'Compare output and time for the selected operator and shift. Check machine assignments before comparing results.',
  'oee-dashboard': 'Overall equipment effectiveness equals availability × performance × quality. Compare lost operating time, speed and rejected parts to locate the largest loss.',
  'energy-dashboard': 'kW measures power at a moment. kWh measures energy used over time. Compare the same production period and check the tariff before interpreting costs.',
  'energy-tariff': 'An energy tariff sets the cost of one kWh. Check the rate and period against the electricity bill before saving.',
  'hour-rates': 'A machine hour rate estimates the cost of one machine hour. Check the machine and currency before changing the rate used for downtime costs.',
  'maintenance-report': 'Compare repair tickets and service history. Check both when the machine stopped and when work was completed.',
  maintenance: 'Use the machine and issue to identify the right service ticket. Assignment identifies who handles it. Check the repair and notes before closing it.',
  reports: 'Choose a report, machines, dates and shift. Check the period above the results before exporting. Production counts output, while quality separates accepted and rejected parts.',
  charts: 'Select a machine and period, then choose the metric to plot. Check the units and time labels. A cumulative series adds output across successive time intervals.',
  quality: 'Review production for the machine and shift. Check rejected quantities and reasons. Good parts are the recorded total after rejects.',
  programs: 'Check the target machine and CNC program revision. A backup preserves a copy. A transfer can affect a real machine, so follow your site approval process.',
  component: 'A component is the part being produced. Confirm the part number, name and cycle time against the machine job.',
  job: 'A job links a part with a production target. Verify the machine and job period before changing the plan.',
  machines: 'The serial number identifies a machine. Verify its plant, line and connection details before changing its setup.',
  shifts: 'A shift defines a working period. Review start, end and breaks. A shift crossing midnight continues into the next date.',
  operators: 'Operator records identify people assigned to production. Verify the person and plant before changing an assignment.',
  assignments: 'Assignments connect operators, machines and shifts. Check the effective date and avoid overlapping assignments.',
  'machine-shifts': 'Choose the machine and working shifts used for its planned production time. Check the effective dates.',
  plants: 'A plant is a production site within the company. Changes affect the machines and people grouped under it.',
  lines: 'A line groups machines within a plant. Verify the parent plant and the machines in the group.',
  profile: 'Review your company, role and contact details. Company admins can manage the picture shared by the team. Changing your password requires your current password.',
  settings: 'Review display and account preferences. Choose the appearance that works best in your work area.',
  notifications: 'Read alerts and program results here. Marking a message read changes your inbox only. A machine alarm must be investigated separately.',
  assistant: 'Ask about a machine, metric and period. Try “Show a bar chart of parts by machine for yesterday”. Check the underlying records before acting on the answer.',
  users: 'A user account belongs to a person. Check their company and role. Grant only the functions needed for their work.',
  roles: 'A role groups permissions. View allows reading, while actions such as editing and resolving grant additional access. Changes can affect every user with the role.',
  companies: 'A company is a separate customer account. Check the name and plan before changing access for its users.',
  plans: 'Plans group features available to customers. Check which companies use a plan before changing it.',
  licensing: 'Review the company, license period and enabled features before making changes.',
  'no-access': 'Your account has no enabled page here. Ask a company administrator to check your role and company permissions.',
};

const actions: [RegExp, string][] = [
  [/generate due tickets/i, 'Create tickets for service that is due under your existing plan. Check the due dates first.'],
  [/show all|^remove the .* filter/i, 'Clear the selected filter to bring other results back into view.'],
  [/^(today|this week|this month|yesterday|last week|last month)$/i, 'Limit the figures to the selected calendar period.'],
  [/overdue|due today/i, 'Open the matching maintenance tickets. Select Show all to remove this restriction.'],
  [/^rules|alarm rules|threshold/i, 'Review when an alarm should be raised or who should receive a notification.'],
  [/^view photo/i, 'Enlarge the picture. Close the viewer to return.'],
  [/^start job/i, 'Record the start of production for the selected job. Check the part and machine first.'],
  [/^end job|^finish job/i, 'Finish reporting production against this job. Check the output first.'],
  [/^stop|^pause/i, 'Review the selected operation before stopping or pausing it.'],
  [/^dismiss/i, 'Hide the message without changing any records.'],
  [/theme/i, 'Switch between light and dark appearance.'],
  [/^resolve\b/i, 'Record how the team handled an alarm. This does not reset the machine or clear a controller fault.'],
  [/breakdown/i, 'Show machines with repair tickets or active alarm breakdowns. A machine may have both.'],
  [/maintenance plan|add schedule/i, 'Review or plan recurring machine service and its due dates.'],
  [/^(running|idle|alarm|offline)\b/i, 'Filter to this machine state. Live changes can move machines in or out of the list.'],
  [/^total\b|^all machines/i, 'Restore the complete machine list.'],
  [/^charts?$/i, 'Compare the current selection graphically.'],
  [/details|history|view record/i, 'Inspect the records and time periods behind a summary.'],
  [/^reset (password|link)|send reset|forgot password/i, 'Use the email recovery flow to set a new password.'],
  [/get the desktop app|add to home screen/i, 'See optional ways to install MEXA or continue in this browser.'],
  [/change password/i, 'Verify your current password and choose a new one.'],
  [/password/i, 'Show or hide the characters in this password field.'],
  [/^sign in|^log in/i, 'Verify your account and open your permitted pages.'],
  [/refresh|retry|reload/i, 'Request fresh readings or retry a failed request.'],
  [/filter|search|apply/i, 'Narrow the results using the current selections.'],
  [/reset|clear filters/i, 'Return the selection to its defaults.'],
  [/export|excel|csv|download|pdf/i, 'Download a copy. Check the date range and protect any company data in the file.'],
  [/print/i, 'Open a print view for the current results.'],
  [/^mark .*read/i, 'Clear the unread indicator without resolving the underlying alert.'],
  [/^new chat/i, 'Start a new conversation without previous questions.'],
  [/^ask |^send question/i, 'Ask the assistant about records you can access.'],
  [/permission|manage access/i, 'Review which features the selected account or role can use.'],
  [/upload|import/i, 'Select a local file. Check its contents and destination before confirming.'],
  [/backup/i, 'Keep a copy of the selected data for recovery.'],
  [/assign/i, 'Link the selected records. Check the machine, person and period.'],
  [/^(add|create|new)\b/i, 'Start a new entry. Review the required fields before saving.'],
  [/^(edit|change|update)\b/i, 'Change the selected record. Check its identity before saving.'],
  [/^(delete|remove|revoke|disable)\b/i, 'Check the selected item carefully. This action may remove data or access.'],
  [/^save|^submit|^confirm/i, 'Apply your entries after checking them.'],
  [/^cancel|^close/i, 'Leave this view. Unsaved edits may be lost.'],
  [/^next|^previous|^back|^first page|^last page/i, 'Move between pages or steps.'],
  [/full.?screen|expand/i, 'Enlarge this view. Use the exit control to return.'],
  [/sort/i, 'Change the order of the results.'],
];

export interface GuideStep { title: string; items: { label: string; text: string }[] }

export function buildGuide(url: string, root: Element): GuideStep[] {
  const path = url.split(/[?#]/)[0].split('/').filter(Boolean);
  const page = path[0] === 'admin' ? path[1] : path[0] === 'dashboard' && path[1] === 'live' ? 'live' : path[0];
  const title = root.querySelector<HTMLElement>('h1')?.innerText?.trim() || 'MEXA';
  const steps: GuideStep[] = [{
    title, items: [{ label: 'Start here', text: pages[page] || 'Review the current company, machine and time period before making changes.' }],
  }];
  const controls = new Map<string, string>();
  for (const el of root.querySelectorAll<HTMLElement>('button, [role=tab], [role=button], [role=switch]')) {
    if (!el.getClientRects().length || el.closest('[hidden],[aria-hidden=true],app-page-guide')) continue;
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('mat-icon, .material-icons, svg, [aria-hidden=true]').forEach(icon => icon.remove());
    const labelledBy = el.getAttribute('aria-labelledby')?.split(/\s+/)
      .map(id => el.ownerDocument.getElementById(id)?.textContent?.trim()).filter(Boolean) ?? [];
    // A KPI button often has only a number in it. Use its stable name
    // and the action provided to screen readers instead of the live value.
    const metric = el.classList.contains('mexa-kpi-open') && labelledBy.length > 0;
    const raw = (metric ? labelledBy[0]!.replace(/:$/, '') : el.getAttribute('aria-label') ||
      labelledBy.join(' ') || el.title || copy.textContent || '').trim().replace(/\s+/g, ' ');
    const label = raw.replace(/^(Running|Idle|Alarm|Offline|Total)\s*:?\s*\d+$/i, '$1');
    if (!label || label.length > 90 || /^\d+$/.test(label)) continue;
    const text = (metric && !/breakdown/i.test(label)
      ? (labelledBy[2] || 'Open the records behind this figure.') : actions.find(([regex]) => regex.test(label))?.[1]) ||
      (el.getAttribute('role') === 'tab' ? 'Switch to this section using the current filters.' :
        el.getAttribute('role') === 'switch' ? 'Turn this setting on or off.' :
        el.hasAttribute('aria-pressed') ? 'Select or deselect this option in the current view.' :
        el.hasAttribute('aria-expanded') ? 'Show or hide the related options.' :
        el.hasAttribute('aria-haspopup') ? 'Open the available choices.' : '');
    if (!text) continue;
    // Row actions often include a serial number or a person's name.
    const group = /^(resolve|edit|delete|remove|disable)\b/i.exec(label)?.[1];
    const name = group || label;
    if (!controls.has(name)) controls.set(name, text);
  }
  const items = [...controls].map(([label, text]) => ({ label, text }));
  for (let i = 0; i < items.length; i += 3) {
    steps.push({ title: 'Page controls', items: items.slice(i, i + 3) });
  }
  if (!['login', 'forgot-password', 'reset-password'].includes(page)) {
    steps.push({ title: 'Around MEXA', items: [
      { label: 'Logo and menus', text: 'The logo opens your first available page. Open a menu to see the pages enabled for your role.' },
      { label: 'Theme and alerts', text: 'The sun or moon switches the theme. The bell, when available, opens your notifications.' },
      { label: 'Account', text: 'Open your picture or initials for profile settings, installation options when available and sign out. On small screens, use the menu button.' },
    ] });
  }
  return steps;
}
