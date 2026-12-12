// الوصول من الموبايل خارج المحل عبر Tailscale. البرنامج يبقى يستمع على 127.0.0.1 فقط، وفيه وضعين:
//  • «أجهزتي بس» (private): «tailscale serve» ← الرابط يفتح على الأجهزة المسجّلة في حساب Tailscale بس.
//  • «رابط مفتوح» (public): «tailscale funnel» ← نفس الرابط يفتح من أي موبايل من المتصفح، من غير تطبيق
//    ولا إيميل على الموبايل. القفل هنا هو تسجيل الدخول في البرنامج (بحماية من التخمين).
// في الحالتين: شهادة https حقيقية، ولا يُفتح أي منفذ على الواي فاي.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { Request } from 'express';

interface Cli {
  cmd: string;
  prefix: string[];
}

function findCli(): Cli | null {
  // للاختبار: TAILSCALE_CLI=<برنامج> و TAILSCALE_CLI_PREFIX=<ملف سكربت>
  if (process.env.TAILSCALE_CLI === 'none') return null; // للاختبار: كأنه غير مثبت
  if (process.env.TAILSCALE_CLI) return { cmd: process.env.TAILSCALE_CLI, prefix: process.env.TAILSCALE_CLI_PREFIX ? [process.env.TAILSCALE_CLI_PREFIX] : [] };
  const candidates =
    process.platform === 'win32'
      ? ['C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe']
      : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
  for (const c of candidates) if (fs.existsSync(c)) return { cmd: c, prefix: [] };
  return null;
}

function run(cli: Cli, args: string[], timeoutMs = 15000): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(cli.cmd, [...cli.prefix, ...args], { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (e: any, out, err) => {
      resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out ?? ''), err: String(err ?? '') + (e?.killed ? '\n(انتهت المهلة)' : '') });
    });
  });
}

export const appPort = () => Number(process.env.NIZEM_PORT || process.env.PORT || 4000);

/** هل الطلب من نفس الجهاز مباشرة (برنامج سطح المكتب) وليس عبر Tailscale من الموبايل؟ */
export function isLocalRequest(req: Request) {
  const sock = req.socket.remoteAddress ?? '';
  const loopback = sock === '127.0.0.1' || sock === '::1' || sock === '::ffff:127.0.0.1';
  const host = String(req.get('x-forwarded-host') ?? req.get('host') ?? '');
  return loopback && !req.get('tailscale-user-login') && !req.get('x-forwarded-for') && !/\.ts\.net(:\d+)?$/i.test(host);
}

const urlIn = (s: string) => s.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0] ?? null;

export interface RemoteStatus {
  installed: boolean;
  running: boolean;
  backendState: string | null;
  loggedIn: boolean;
  needsLoginUrl: string | null;
  dnsName: string | null;
  tailnet: string | null;
  httpsAvailable: boolean;
  serveActive: boolean;
  servePort: number | null;
  funnelOn: boolean;
  /** الرابط مفتوح لأي موبايل (Funnel شغال على منفذ البرنامج) */
  publicOn: boolean;
  url: string | null;
  appPort: number;
  error: string | null;
}

export async function remoteStatus(): Promise<RemoteStatus> {
  const port = appPort();
  const base: RemoteStatus = { installed: false, running: false, backendState: null, loggedIn: false, needsLoginUrl: null, dnsName: null, tailnet: null, httpsAvailable: false, serveActive: false, servePort: null, funnelOn: false, publicOn: false, url: null, appPort: port, error: null };
  const cli = findCli();
  if (!cli) return base;
  base.installed = true;
  const st = await run(cli, ['status', '--json']);
  let s: any = null;
  try {
    s = JSON.parse(st.out);
  } catch {
    base.error = (st.err || st.out).trim().slice(0, 300) || 'تعذّر قراءة حالة Tailscale — تأكد أن البرنامج يعمل';
    return base;
  }
  base.backendState = s.BackendState ?? null;
  base.running = s.BackendState === 'Running';
  base.loggedIn = base.running;
  base.needsLoginUrl = s.AuthURL || null;
  base.dnsName = s.Self?.DNSName ? String(s.Self.DNSName).replace(/\.$/, '') : null;
  base.tailnet = s.CurrentTailnet?.Name ?? s.MagicDNSSuffix ?? null;
  base.httpsAvailable = Array.isArray(s.CertDomains) && s.CertDomains.length > 0;
  if (!base.running) return base;

  const sv = await run(cli, ['serve', 'status', '--json']);
  try {
    const j = sv.out.trim() ? JSON.parse(sv.out) : {};
    for (const [hostPort, cfg] of Object.entries<any>(j.Web ?? {})) {
      if (!hostPort.endsWith(':443')) continue;
      for (const h of Object.values<any>(cfg?.Handlers ?? {})) {
        const m = String(h?.Proxy ?? '').match(/^https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/);
        if (m) base.servePort = Number(m[1]);
      }
    }
    base.funnelOn = Object.values(j.AllowFunnel ?? {}).some(Boolean);
  } catch {
    /* لا يوجد إعداد serve */
  }
  base.serveActive = base.servePort === port;
  base.publicOn = base.serveActive && base.funnelOn;
  if (base.serveActive && base.dnsName) base.url = `https://${base.dnsName}`;
  return base;
}

export type RemoteMode = 'private' | 'public';

/** تفعيل: https://<الجهاز>.ts.net → http://127.0.0.1:<منفذ البرنامج> (يبقى مفعّلًا بعد إعادة التشغيل) */
export async function enableRemote(mode: RemoteMode = 'private') {
  const cli = findCli();
  if (!cli) return { ok: false, error: 'Tailscale غير مثبت على هذا الجهاز' };
  const target = `http://127.0.0.1:${appPort()}`;
  let r;
  if (mode === 'public') {
    r = await run(cli, ['funnel', '--bg', '--https=443', target], 30000);
  } else {
    // لو كان مفتوح للعامة، نقفله الأول وبعدين نرجّع الرابط لأجهزة الحساب بس
    const st = await remoteStatus();
    if (st.funnelOn) await run(cli, ['funnel', '--https=443', 'off']);
    r = await run(cli, ['serve', '--bg', '--https=443', target], 25000);
  }
  const text = `${r.out}\n${r.err}`;
  if (r.code !== 0) {
    const consent = urlIn(text);
    return {
      ok: false,
      consentUrl: consent,
      error: consent
        ? mode === 'public'
          ? 'محتاج توافق على «Funnel» (الرابط المفتوح) في حساب Tailscale مرة واحدة — افتح الرابط ووافق ثم اضغط تشغيل مرة أخرى'
          : 'يجب تفعيل HTTPS لشبكتك في Tailscale أولًا — افتح الرابط ووافق ثم اضغط تفعيل مرة أخرى'
        : text.trim().slice(0, 400),
    };
  }
  return { ok: true };
}

export async function disableRemote() {
  const cli = findCli();
  if (!cli) return { ok: false, error: 'Tailscale غير مثبت على هذا الجهاز' };
  await run(cli, ['funnel', '--https=443', 'off']); // لو مش شغال بيرجع خطأ عادي — نتجاهله
  const r = await run(cli, ['serve', '--https=443', 'off']);
  if (r.code !== 0 && !/not found|no serve config|nothing to/i.test(`${r.out}${r.err}`)) return { ok: false, error: `${r.out}\n${r.err}`.trim().slice(0, 400) };
  return { ok: true };
}
