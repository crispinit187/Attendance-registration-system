import { useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { api } from '../lib/api';
import { scanUrl } from '../lib/qrurl';
import { download, errMsg } from '../lib/format';
import { useToast } from './ui';

/** Pieces shared by every role's dashboard: counting numbers, growing bars, the arrivals curve and the QR download. */
export const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
export const safeName = (t: string) => t.replace(/[^\w-]+/g, '_');
export const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A number that counts up when it first appears and glides to its new value when it changes. */
export function useCount(to: number, ms = 1000) {
  const [v, setV] = useState(() => (reduced() ? to : 0));
  const from = useRef(reduced() ? to : 0);
  useEffect(() => {
    if (reduced()) { setV(to); return; }
    const start = performance.now(), a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const val = a + (to - a) * (1 - Math.pow(1 - k, 3));
      setV(Math.round(val)); from.current = val;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return v;
}
export const Count = ({ n }: { n: number }) => <>{useCount(n)}</>;

/** True one moment after the page appears, so bars and columns can grow from nothing. */
export function useGrown(delay = 350) {
  const [on, setOn] = useState(reduced());
  useEffect(() => { const t = setTimeout(() => setOn(true), delay); return () => clearTimeout(t); }, [delay]);
  return on;
}

export const shortLabel = (t: string, i: number) => {
  const m = t.match(/^(\S)\S*\s+(\d+)$/);
  return m ? `${m[1]!.toUpperCase()}${m[2]}` : t.length <= 6 ? t : `#${i + 1}`;
};
export const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'good morning' : h < 17 ? 'good afternoon' : 'good evening'; };
export const rise = (i: number) => ({ '--i': i } as React.CSSProperties);

export function Spark({ data, w = 74, h = 26 }: { data: number[]; w?: number; h?: number }) {
  const max = Math.max(1, ...data), pts = data.map((d, i) => [(i / Math.max(1, data.length - 1)) * (w - 4) + 2, h - 3 - (d / max) * (h - 6)] as const);
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path className="dash-draw" d={pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')} fill="none" stroke="var(--c3)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function Curve({ data }: { data: number[] }) {
  const W = 400, H = 70, max = Math.max(1, ...data);
  const pts = [0, ...data].map((d, i, a) => [(i / Math.max(1, a.length - 1)) * W, H - 6 - (d / max) * (H - 14)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: '100%', height: 70, display: 'block' }} role="img" aria-label="People arriving since the list opened">
      <path className="dash-fade" d={`${line} L${W} ${H} L0 ${H} Z`} fill="var(--accent-soft)" />
      <path className="dash-draw" d={line} fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Bars({ rows, tone }: { rows: { name: string; n: number }[]; tone?: 'c3' }) {
  const grown = useGrown(), total = rows.reduce((s, r) => s + r.n, 0), max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <div className="muted small">Nothing to show yet.</div>;
  return (
    <>{rows.map((r) => (
      <div className="hbar" key={r.name}>
        <div className="t"><span>{r.name}</span><span>{r.n} · {Math.round((100 * r.n) / Math.max(1, total))}%</span></div>
        <div className="track"><div className={`fill ${tone ?? ''}`} style={{ width: grown ? `${(r.n / max) * 100}%` : 0, transition: 'width 1s cubic-bezier(.2,.8,.2,1)' }} /></div>
      </div>
    ))}</>
  );
}


export function QrDownloadButton({ listId, title }: { listId: string; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  useEffect(() => {
    if (!url || !busy) return;
    ref.current?.querySelector('canvas')?.toBlob((b) => { if (b) download(b, `${safeName(title)}-QR.png`); setBusy(false); setUrl(null); });
  }, [url, busy, title]);
  return (
    <>
      <button className="btn small" disabled={busy} onClick={async () => {
        setBusy(true);
        try { const q = await api.qr(listId); setUrl(scanUrl(q.list_id, q.token)); } catch (e) { toast(errMsg(e)); setBusy(false); }
      }}>Download QR</button>
      {url && <div ref={ref} style={{ position: 'fixed', left: -9999, top: 0 }}><QRCodeCanvas value={url} size={1024} marginSize={4} level="M" /></div>}
    </>
  );
}
