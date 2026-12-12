// محاكاة أمر tailscale للاختبار فقط — الحالة في ملف JSON (FAKE_TS_STATE)
// الأوضاع: FAKE_TS_MODE = needs-login | no-https | ok | funnel | no-funnel
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.FAKE_TS_STATE;
const st = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { serve: null, calls: [] };
const mode = st.mode || process.env.FAKE_TS_MODE || 'ok';
st.calls.push(args);
const save = () => fs.writeFileSync(file, JSON.stringify(st));
const DNS = 'nizem-laptop.tail1234.ts.net';

if (args[0] === 'status' && args[1] === '--json') {
  const running = mode !== 'needs-login';
  console.log(
    JSON.stringify({
      BackendState: running ? 'Running' : 'NeedsLogin',
      AuthURL: running ? '' : 'https://login.tailscale.com/a/abc123',
      Self: { DNSName: DNS + '.', Online: running },
      CurrentTailnet: { Name: 'owner@example.com' },
      CertDomains: mode === 'no-https' || !running ? null : [DNS],
    }),
  );
  save();
  process.exit(0);
}
if (args[0] === 'serve' && args[1] === 'status') {
  const out = st.serve ? { TCP: { 443: { HTTPS: true } }, Web: { [DNS + ':443']: { Handlers: { '/': { Proxy: st.serve } } } }, ...(mode === 'funnel' || st.funnel ? { AllowFunnel: { [DNS + ':443']: true } } : {}) } : {};
  console.log(JSON.stringify(out));
  save();
  process.exit(0);
}
if (args[0] === 'funnel' && args.includes('off')) {
  st.funnel = false;
  st.serve = null;
  save();
  process.exit(0);
}
if (args[0] === 'funnel' && args.includes('--bg')) {
  if (mode === 'no-funnel') {
    console.error('Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=n123\n');
    save();
    process.exit(1);
  }
  st.serve = args[args.length - 1];
  st.funnel = true;
  save();
  console.log('Available on the internet:\n\nhttps://' + DNS + '/\n|-- proxy ' + st.serve + '\n\nFunnel started and running in the background.');
  process.exit(0);
}
if (args[0] === 'serve' && args.includes('off')) {
  st.serve = null;
  save();
  process.exit(0);
}
if (args[0] === 'serve' && args.includes('--bg')) {
  if (mode === 'no-https') {
    console.error('Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=n123\n');
    save();
    process.exit(1);
  }
  st.serve = args[args.length - 1];
  save();
  console.log(`Available within your tailnet:\n\nhttps://${DNS}/\n|-- proxy ${st.serve}\n\nServe started and running in the background.`);
  process.exit(0);
}
console.error('unknown command ' + args.join(' '));
save();
process.exit(2);
