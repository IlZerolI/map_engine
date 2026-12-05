const PORT = 9333;
try {
  const info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await new Promise((r) => setTimeout(r, 1500));
  console.log('closed CDP browser');
} catch (err) {
  console.log('nothing to close:', err.message);
}
process.exit(0);
