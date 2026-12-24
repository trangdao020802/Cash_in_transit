(() => {
  const {origin} = location;
  const channel = 'zhn-hub/v2';
  if (window.top !== window) return;

  let connection;
  const relay = message => window.postMessage({...message, channel, direction: 'bridge'}, origin);
  const ready = () => relay({type: 'ready', version: chrome.runtime.getManifest().version});

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== origin) return;
    const message = event.data;
    if (message?.channel !== channel || message.direction !== 'site') return;
    if (message.type === 'probe') {
      ready();
      return;
    }
    if (message.type === 'cancel' && connection?.id === message.id) {
      connection.port.disconnect();
      connection = undefined;
      return;
    }
    if (message.type !== 'pull' || typeof message.id !== 'string' || connection) return;
    const {id, job} = message;
    try {
      const port = chrome.runtime.connect({name: 'zhn-hub'});
      connection = {port, id};
      port.onMessage.addListener(payload => {
        if (payload?.id !== id) return;
        relay(payload);
        if (['done', 'error'].includes(payload.type)) {
          connection = undefined;
          port.disconnect();
        }
      });
      port.onDisconnect.addListener(() => {
        if (connection?.port !== port) return;
        connection = undefined;
        relay({type: 'error', id, message: 'Tiện ích đã ngắt kết nối. Tải lại trang rồi thử lại.'});
      });
      port.postMessage({id, job});
    } catch {
      connection = undefined;
      relay({type: 'error', id, message: 'Tiện ích vừa được cập nhật. Tải lại trang rồi thử lại.'});
    }
  });

  ready();
})();
