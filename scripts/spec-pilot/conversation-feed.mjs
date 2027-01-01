// Shared by the desktop bundle and tests. Never group across an answer, a
// permission request, a failure or a turn boundary. Keep source event IDs
// so the native search and review links can reveal the right command.
export function groupActivity(items) {
  const rows = [];
  for (const item of items) {
    const last = rows.at(-1);
    const failed = feedFailed(item);
    const capture = ['browser', 'image'].includes(item.kind) && item.images?.length;
    if (capture && !failed && !item.detail) {
      if (last?.gallery && last.turnId === item.turnId && last.kind === item.kind) {
        last.images.push(...item.images);
        last.captures.push(item);
      } else {
        rows.push({ ...item, gallery:true, captures:[item], images:[...item.images] });
      }
      continue;
    }
    if (failed || capture || ['interrupted','declined'].includes(item.status) || !['command', 'tool', 'browser', 'reasoning'].includes(item.kind)) {
      rows.push(item);
      continue;
    }
    if (last?.kind === 'activity-group' && last.turnId === item.turnId && last.type === item.kind) {
      last.items.push(item);
    } else {
      rows.push({ kind:'activity-group', id:'activity:'+item.id, turnId:item.turnId,
        type:item.kind, startMs:Date.parse(item.at), items:[item] });
    }
  }
  return rows;
}

export function feedFailed(item) {
  return item.status === 'failed' || (Number.isInteger(item.exitCode) && item.exitCode !== 0)
    || / reported an error$/.test(item.title || '');
}

export function activityCaption(row) {
  const count = row.items.length;
  const first = row.items[0];
  if (row.type === 'reasoning') return count === 1 ? 'Reasoning summary' : count+' reasoning summaries';
  if (row.type === 'command') {
    if (count === 1) {
      const label = (first.title || '').replace(/\s+/g, ' ').trim();
      const action = first.exitCode === 0 ? 'Ran' : first.status === 'completed' ? 'Completed' : 'Command';
      return action+' '+(label.length > 58 ? label.slice(0,57)+'…' : label);
    }
    const done = row.items.every(item => Number.isInteger(item.exitCode) || item.status === 'completed');
    return (done ? 'Ran ' : '')+count+' commands';
  }
  if (count === 1 && first.title) return first.title;
  return count+(row.type === 'browser' ? ' browser actions' : ' tool calls');
}

export function reviewCaption(review) {
  const failed = review.tests.filter(test => Number.isInteger(test.exitCode) && test.exitCode !== 0).length;
  const pending = review.tests.filter(test => !Number.isInteger(test.exitCode)).length;
  const count = review.changes.length;
  const parts = [];
  if (count) parts.push(count === 1 ? 'View changes' : count+' change sets');
  if (review.tests.length) {
    const n = review.tests.length;
    parts.push(n+(n === 1 ? ' test command' : ' test commands')+(!pending && !failed ? ' passed' : ''));
    if (failed) parts.push(failed+' failed');
    if (pending) parts.push(pending+' unverified');
  }
  if (review.evidence.length) parts.push(review.evidence.length === 1 ? '1 image' : review.evidence.length+' images');
  return parts.join(' · ') || review.title;
}

// Count only lines inside unified diff hunks. Omit totals on partial data.
export function diffTotals(diff) {
  if (!diff || diff.length >= 12000) return null;
  let added = 0, removed = 0, hunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) hunk = false;
    if (line.startsWith('@@ ')) hunk = true;
    if (hunk && line.startsWith('+')) added++;
    if (hunk && line.startsWith('-')) removed++;
  }
  return added || removed ? {added, removed} : null;
}

// The button and preview share the conversation's object URL lifetime.
// Never open a product browser tab just to inspect a message attachment.
function toggleFeedImage(button, url, alt) {
  const container = button.closest('.conversation-evidence, .message, .conversation-detail') || button.parentElement;
  const wasOpen = button.getAttribute('aria-expanded') === 'true';
  container.querySelector('.feed-zoom')?.remove();
  for (const other of container.querySelectorAll('[data-feed-image]')) other.setAttribute('aria-expanded','false');
  if (wasOpen) return;
  const preview = document.createElement('button');
  preview.type = 'button';
  preview.className = 'feed-zoom';
  preview.setAttribute('aria-label','Close image preview');
  const img = document.createElement('img');
  img.src = url;
  img.alt = alt;
  preview.append(img, document.createTextNode(alt));
  preview.onclick = () => {
    preview.remove();
    button.setAttribute('aria-expanded','false');
    button.focus();
  };
  button.dataset.feedImage = '';
  button.setAttribute('aria-expanded','true');
  container.append(preview);
  preview.scrollIntoView({block:'nearest'});
}

function decorateFeedEntry(element, item) {
  element.dataset.feedKind = item.type && item.kind === 'activity-group' ? item.type : item.kind;
  if (feedFailed(item) || (item.kind === 'turn-review' && item.tests.some(feedFailed))) {
    element.classList.add('feed-failed');
  }
  if (item.kind === 'browser' || item.kind === 'tool') {
    const calls = item.captures || [item];
    const lines = [];
    for (const call of calls) {
      const info = [call.toolName, call.images?.length ? call.title : '',
        Number.isFinite(call.durationMs) ? (call.durationMs/1000).toFixed(1)+'s' : '',
        Number.isInteger(call.resultCount) ? call.resultCount+(call.resultCount === 1 ? ' result' : ' results') : ''];
      if (info.some(Boolean)) lines.push(info.filter(Boolean).join(' · '));
      lines.push(...(call.toolProgress || []));
    }
    if (lines.length) {
      const info = document.createElement('div');
      info.className = 'feed-info';
      info.textContent = lines.join('\n');
      if (item.images?.length) {
        const details = document.createElement('details');
        details.dataset.disclosure = item.id+':calls';
        const summary = document.createElement('summary');
        summary.textContent = 'Tool details';
        details.append(summary,info);
        element.append(details);
      } else element.append(info);
    }
  }
  if (item.kind === 'command' && feedFailed(item)) {
    const code = Number.isInteger(item.exitCode) ? ' · exit '+item.exitCode : '';
    const title = activityCaption({type:'command', items:[item]}).replace(/^(Command|Completed|Ran) /, '');
    element.querySelector('summary').textContent = 'Failed'+code+' · '+title;
  }
  if (item.kind === 'message' && item.role === 'assistant' && !item.streaming &&
      item.text && !element.querySelector('.sm-copy')) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'feed-copy';
    copy.setAttribute('aria-label','Copy response');
    copy.title = 'Copy response';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(item.text);
        copy.textContent = 'Copied';
      } catch { copy.textContent = 'Select the response to copy'; }
    };
    element.append(copy);
  }
}
