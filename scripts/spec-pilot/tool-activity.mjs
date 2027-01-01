// Keep event metadata and published progress. Arbitrary tool arguments, raw
// results, credentials and private reasoning do not belong in chat history.
export function progressLine(value) {
  if (typeof value !== 'string') return '';
  const line=value.replace(/\s+/g,' ').trim();
  if (/bearer\s|password|credential|token|api[_ -]?key|secret|cookie|authorization|https?:\/\/\S+[?@]|\bsk-/i.test(line)) return '';
  return line.slice(0,400);
}

export function describeTool(item, entry) {
  const name = [item.server || item.namespace, item.tool].filter(Boolean).join('/').slice(0,300);
  switch (item.type) {
    case 'imageView':
      return {kind:'tool', title:'View image', detail:String(item.path || '').split(/[\\/]/).pop().slice(0,180)};
    case 'webSearch':
      return {kind:'tool', title:'Web search', detail:progressLine(item.query)};
    case 'dynamicToolCall':
    case 'collabAgentToolCall':
      entry = {kind:'tool',title:name || 'Agent tool',status:item.status};
      break;
    case 'mcpToolCall':
    case 'agentToolCall':
      break;
    default:
      return entry;
  }
  const failure = item.status === 'failed' || item.error || item.result?.isError || item.success === false;
  const output = item.result?.content || item.contentItems;
  const error = failure && progressLine(item.error?.message);
  return { ...entry,
    ...(name && name !== entry.title ? {toolName:name} : {}),
    ...(failure ? {status:'failed'} : {}),
    ...(error && !entry.detail ? {detail:error} : {}),
    ...(Number.isFinite(item.durationMs) && item.durationMs >= 0 ? {durationMs:item.durationMs} : {}),
    ...(Array.isArray(output) ? {resultCount:output.length} : {}),
  };
}
