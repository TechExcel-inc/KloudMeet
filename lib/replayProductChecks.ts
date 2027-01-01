const actions = [
  { id: 'writes', label: 'Open the saved writing list and close it with Escape' },
  { id: 'options', label: 'Open the writing actions menu and close it with Escape' },
  { id: 'media', label: 'Check whether the recording has loaded' },
  { id: 'create', label: 'Check access to create an AI Write' },
];

type Menu = { current: HTMLDetailsElement | null };

export function connectReplayChecks(recording: string, picker: Menu, options: Menu, canCreate: boolean) {
  let disposed = false;
  let busy = false;
  async function receive(event: MessageEvent) {
    const data = event.data;
    if (event.source !== window.parent || !/^http:\/\/127\.0\.0\.1:5[12]9[56]$/.test(event.origin) ||
        data?.recording !== recording || typeof data.requestId !== 'string') return;
    const reply = (result: object) => {
      if (!disposed) window.parent.postMessage({ type: 'pilot-check-result', requestId: data.requestId, ...result }, event.origin);
    };
    if (data.type === 'pilot-list-checks') return reply({ actions });
    if (data.type !== 'pilot-run-check' || !actions.some(a => a.id === data.action)) return;
    if (busy) return reply({ status: 'blocked' });
    if (data.action === 'create') {
      const button = document.querySelector('button[data-replay-write]:enabled');
      return reply({ status: canCreate && button?.getClientRects().length ? 'passed' : 'blocked' });
    }
    if (data.action === 'media') {
      const video = document.querySelector('video');
      return reply({ status: video?.error ? 'failed' : video && video.readyState >= 1 ? 'passed' : 'blocked' });
    }
    const menu = data.action === 'writes' ? picker.current : options.current;
    const trigger = menu?.querySelector('summary');
    if (!menu || !trigger?.getClientRects().length || menu.open || picker.current?.open || options.current?.open ||
        document.querySelector('dialog[open]')) return reply({ status: 'blocked' });
    busy = true;
    const focus = document.activeElement;
    try {
      trigger.scrollIntoView({ block: 'nearest' });
      trigger.click();
      await new Promise(resolve => setTimeout(resolve, 750));
      if (disposed || !menu.isConnected || !menu.open) return reply({ status: 'failed' });
      const visible = Array.from(menu.querySelectorAll('button:enabled')).some(b => b.getClientRects().length);
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      reply({ status: menu.open ? 'failed' : visible ? 'passed' : 'blocked' });
    } finally {
      if (menu.open) menu.open = false;
      if (document.activeElement === trigger && focus instanceof HTMLElement && focus.isConnected) focus.focus({preventScroll:true});
      busy = false;
    }
  }
  window.addEventListener('message', receive);
  return () => { disposed = true; window.removeEventListener('message', receive); };
}
