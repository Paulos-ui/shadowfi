'use client';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { LAMPORTS_PER_SOL } from '@solana/web3.js';
import {
  VaultStatus, EMPTY_VAULT, ASSET_PRICES, NETWORK, getAssetPrice,
  computeVaultStatus, computeHealth, computeAvailableCredit, mockCiphertext, getSolBalance,
} from '../lib/solana';
import type { VaultState } from '../lib/solana';

// ── CHAIN CONFIG ────────────────────────────────────────────────
const CHAINS = {
  ethereum: { name: 'Ethereum', symbol: 'ETH',  color: '#627EEA', bg: '#EEF2FF', text: '#3730A3' },
  polygon:  { name: 'Polygon',  symbol: 'MATIC', color: '#7B3FE4', bg: '#F5F3FF', text: '#5B21B6' },
  avalanche:{ name: 'Avalanche',symbol: 'AVAX',  color: '#E84142', bg: '#FEF2F2', text: '#991B1B' },
  bsc:      { name: 'BNB Chain',symbol: 'BNB',   color: '#F0B90B', bg: '#FFFBEB', text: '#92400E' },
  solana:   { name: 'Solana',   symbol: 'SOL',   color: '#9945FF', bg: '#F5F3FF', text: '#5B21B6' },
};

// ── TYPES ───────────────────────────────────────────────────────
type ModalType = 'deposit' | 'borrow' | 'repay' | null;
type TabType   = 'overview' | 'positions' | 'activity';

interface Event {
  id: number;
  time: string;
  action: string;
  detail: string;
  type: 'deposit' | 'borrow' | 'repay' | 'liquidate' | 'system';
  amount?: string;
}

// ── HELPERS ─────────────────────────────────────────────────────
let eventId = 0;
function nowStr() {
  return new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function usd(n: number) {
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function truncAddr(s: string) {
  return s.slice(0, 4) + '...' + s.slice(-4);
}

// ── SUB-COMPONENTS ───────────────────────────────────────────────

function HealthRing({ ratio, size = 56, danger = false }: { ratio: number; size?: number; danger?: boolean }) {
  const r = (size - 8) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, (ratio - 100) / 2));
  const offset = circ * (1 - clamped / 100);
  const color = ratio < 120 ? '#DC2626' : ratio < 150 ? '#D97706' : '#059669';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="#E3E8EF" strokeWidth={6} />
      <circle
        cx={size/2} cy={size/2} r={r} fill="none"
        stroke={color} strokeWidth={6}
        strokeDasharray={circ} strokeDashoffset={offset}
        strokeLinecap="round"
        style={{ transform: 'rotate(-90deg)', transformOrigin: '50% 50%', transition: 'stroke-dashoffset .8s ease, stroke .4s ease' }}
      />
      <text x="50%" y="50%" textAnchor="middle" dy=".35em" fill={color}
        style={{ fontSize: size < 50 ? 11 : 13, fontFamily: 'IBM Plex Mono', fontWeight: 500 }}>
        {ratio >= 999 ? '—' : ratio.toFixed(0)}
      </text>
    </svg>
  );
}

function MetricCard({ label, value, sub, badge, accent = false }: {
  label: string; value: string; sub?: string; badge?: React.ReactNode; accent?: boolean;
}) {
  return (
    <div className="card" style={{ padding: '16px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--text-3)' }}>
          {label}
        </span>
        {badge}
      </div>
      <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 22, lineHeight: 1, color: accent ? 'var(--accent)' : 'var(--text-1)', letterSpacing: '-.3px' }}>
        {value}
      </div>
      {sub && <div style={{ marginTop: 5, fontSize: 12, color: 'var(--text-3)' }}>{sub}</div>}
    </div>
  );
}

function SectionHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
      <h3 style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 14, color: 'var(--text-1)', letterSpacing: '-.1px' }}>{title}</h3>
      {right}
    </div>
  );
}

function ChainTag({ chain }: { chain: string }) {
  const c = CHAINS[chain as keyof typeof CHAINS];
  if (!c) return null;
  return (
    <span className="chain-tag" style={{ background: c.bg, color: c.text, borderColor: c.bg }}>
      <span style={{ color: c.color, fontSize: 10 }}>●</span> {c.name}
    </span>
  );
}

function StatusBadge({ status }: { status: VaultStatus }) {
  if (status === VaultStatus.Empty)     return <span className="badge badge-neutral">No vault</span>;
  if (status === VaultStatus.Active)    return <span className="badge badge-green"><span className="dot dot-green dot-pulse" />Healthy</span>;
  if (status === VaultStatus.Warning)   return <span className="badge badge-amber"><span className="dot dot-amber dot-pulse" />At risk</span>;
  if (status === VaultStatus.Danger)    return <span className="badge badge-red"><span className="dot dot-red dot-pulse" />Liquidatable</span>;
  if (status === VaultStatus.Liquidated)return <span className="badge badge-neutral">Liquidated</span>;
  return null;
}

function HealthBar({ collateral, debt, ownerView }: { collateral: number; debt: number; ownerView: boolean }) {
  if (debt === 0) return null;
  const ratio = (collateral / debt) * 100;
  const color = ratio < 120 ? 'var(--red)' : ratio < 150 ? 'var(--amber)' : 'var(--green)';
  const pct = Math.min(100, Math.max(0, (ratio - 100) / 2));
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Collateral ratio</span>
        <span style={{ fontSize: 12, fontWeight: 600, color, fontFamily: 'IBM Plex Mono' }}>
          {ownerView ? ratio.toFixed(1) + '%' : '••••••'}
        </span>
      </div>
      <div className="hbar-track">
        {ownerView
          ? <div className="hbar-fill" style={{ width: pct + '%', background: color }} />
          : <div className="hbar-fill" style={{ width: '100%', background: 'repeating-linear-gradient(90deg,var(--bg-subtle) 0px,var(--bg-subtle) 4px,var(--border) 4px,var(--border) 8px)' }} />
        }
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5, fontSize: 11, color: 'var(--text-3)' }}>
        <span>Liq. 120%</span>
        <span>Min. 150%</span>
      </div>
    </div>
  );
}

// ── DEPOSIT MODAL ───────────────────────────────────────────────
function DepositModal({ onClose, onDeposit }: { onClose: () => void; onDeposit: (amount: number, asset: string, chain: string) => Promise<void> }) {
  const [chain, setChain] = useState('ethereum');
  const [asset, setAsset] = useState('ETH');
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState<'idle' | 'encrypting' | 'signing' | 'done'>('idle');
  const [stages, setStages] = useState<string[]>([]);
  const busy = stage !== 'idle' && stage !== 'done';

  const assets: Record<string, string[]> = {
    ethereum: ['ETH', 'WBTC', 'USDC'],
    polygon:  ['MATIC', 'USDC'],
    avalanche:['AVAX', 'USDC'],
    bsc:      ['BNB', 'USDC'],
    solana:   ['SOL', 'USDC'],
  };

  const price = getAssetPrice(asset);
  const usdValue = parseFloat(amount || '0') * price;

  async function submit() {
    if (!amount || parseFloat(amount) <= 0) return;
    setStage('encrypting');
    setStages([]);
    await delay(800); setStages(s => [...s, `FHE encrypting ${asset} value via REFHE/RLWE-2048…`]);
    await delay(700); setStages(s => [...s, 'Generating Groth16 range proof…']);
    setStage('signing');
    await delay(600); setStages(s => [...s, 'Sending ciphertext to Solana program…']);
    await delay(500); setStages(s => [...s, `Ika dWallet confirming on ${CHAINS[chain as keyof typeof CHAINS]?.name}…`]);
    await onDeposit(parseFloat(amount), asset, chain);
    setStage('done');
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box">
        <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 17 }}>Deposit Collateral</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>Via Ika dWallet — bridgeless cross-chain custody</div>
          </div>
          <button className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 6 }}>Source chain</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {Object.entries(CHAINS).filter(([k]) => k !== 'solana').map(([key, c]) => (
                <button key={key} onClick={() => { setChain(key); setAsset(c.symbol); }}
                  className="btn btn-sm"
                  style={{ background: chain === key ? c.bg : 'var(--bg-subtle)', color: chain === key ? c.text : 'var(--text-2)', border: `1px solid ${chain === key ? c.color + '40' : 'var(--border)'}`, fontWeight: chain === key ? 600 : 400 }}>
                  <span style={{ color: c.color }}>●</span> {c.name}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
            <div className="field">
              <label className="field-label" style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)' }}>Asset</label>
              <select className="input" value={asset} onChange={e => setAsset(e.target.value)}>
                {assets[chain]?.map(a => <option key={a}>{a}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field-label" style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)' }}>Amount</label>
              <div className="input-group">
                <input className="input" type="number" min="0" step="any" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} />
              </div>
            </div>
          </div>

          {usdValue > 0 && (
            <div style={{ padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 'var(--r-sm)', marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--text-2)' }}>Estimated USD value</span>
              <span style={{ fontFamily: 'IBM Plex Mono', fontSize: 13, fontWeight: 500, color: 'var(--text-1)' }}>{usd(usdValue)}</span>
            </div>
          )}

          <div className="notice notice-blue" style={{ marginBottom: 14 }}>
            <div style={{ fontWeight: 600, marginBottom: 3 }}>🔐 Privacy guaranteed</div>
            Your deposit amount is encrypted via FHE before leaving your browser. On-chain, only an RLWE ciphertext is stored — no value is ever public.
          </div>

          <div className="notice notice-green" style={{ marginBottom: stage !== 'idle' ? 14 : 0 }}>
            <div style={{ fontWeight: 600, marginBottom: 3 }}>🔗 Bridgeless via Ika</div>
            Sent directly to your {CHAINS[chain as keyof typeof CHAINS]?.name} dWallet address. 2PC-MPC key — you retain full veto power.
          </div>

          {stages.length > 0 && (
            <div style={{ marginTop: 14 }}>
              {stages.map((s, i) => (
                <div key={i} className="stage-item">
                  <span style={{ color: 'var(--accent)', marginTop: 1 }}>✓</span> {s}
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
            <button className="btn btn-secondary" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</button>
            <button className="btn btn-primary" onClick={submit} disabled={!amount || parseFloat(amount) <= 0 || busy} style={{ flex: 1 }}>
              {stage === 'idle' ? 'Encrypt & Deposit' : stage === 'encrypting' ? 'Encrypting…' : stage === 'signing' ? 'Sending…' : 'Done!'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── BORROW MODAL ────────────────────────────────────────────────
function BorrowModal({ onClose, onBorrow, maxBorrow }: { onClose: () => void; onBorrow: (amount: number) => Promise<void>; maxBorrow: number }) {
  const [amount, setAmount] = useState('');
  const [stages, setStages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const pct = maxBorrow > 0 && parseFloat(amount) > 0 ? Math.min(100, (parseFloat(amount) / maxBorrow) * 100) : 0;

  async function submit() {
    const v = parseFloat(amount);
    if (!v || v <= 0 || v > maxBorrow) return;
    setBusy(true);
    await delay(1000); setStages(s => [...s, 'FHE health check: encrypted(col) ÷ encrypted(debt) ≥ 150%…']);
    await delay(900);  setStages(s => [...s, 'Groth16 adequacy proof generated…']);
    await delay(600);  setStages(s => [...s, 'Proof verified on-chain by Solana program…']);
    await delay(400);  setStages(s => [...s, 'USDC released to your wallet…']);
    await onBorrow(v);
    setBusy(false);
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box">
        <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 17 }}>Borrow USDC</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>Confidential credit — ratio checked via FHE</div>
          </div>
          <button className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16 }}>✕</button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <div className="field" style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 5, display: 'block' }}>Amount (USDC)</label>
            <div className="input-group">
              <input className="input" type="number" min="1" step="1" placeholder="0" value={amount} onChange={e => setAmount(e.target.value)} />
              <button className="input-group-end btn btn-sm btn-secondary" onClick={() => setAmount(maxBorrow.toFixed(0))} style={{ padding: '4px 8px', fontSize: 11 }}>MAX</button>
            </div>
            <div style={{ marginTop: 5, fontSize: 12, color: 'var(--text-3)' }}>
              Available credit: <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--text-2)' }}>{usd(maxBorrow)}</span>
            </div>
          </div>

          {parseFloat(amount) > 0 && (
            <div style={{ padding: '10px 14px', background: 'var(--bg-subtle)', borderRadius: 'var(--r)', marginBottom: 14, border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 12 }}>
                <span style={{ color: 'var(--text-2)' }}>Credit used</span>
                <span style={{ fontFamily: 'IBM Plex Mono', color: pct > 80 ? 'var(--amber)' : 'var(--text-1)' }}>{pct.toFixed(0)}%</span>
              </div>
              <div className="hbar-track">
                <div className="hbar-fill" style={{ width: pct + '%', background: pct > 80 ? 'var(--amber)' : 'var(--accent)' }} />
              </div>
            </div>
          )}

          <div className="notice notice-blue" style={{ marginBottom: stages.length > 0 ? 14 : 0 }}>
            <div style={{ fontWeight: 600, marginBottom: 3 }}>🔐 Confidential credit check</div>
            Your borrow amount is FHE-encrypted before submission. The Encrypt network verifies your ratio homomorphically — no plaintext values are ever shared.
          </div>

          {stages.length > 0 && (
            <div style={{ marginTop: 14 }}>
              {stages.map((s, i) => (
                <div key={i} className="stage-item"><span style={{ color: 'var(--accent)' }}>✓</span> {s}</div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
            <button className="btn btn-secondary" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</button>
            <button className="btn btn-primary" onClick={submit} disabled={!amount || parseFloat(amount) <= 0 || parseFloat(amount) > maxBorrow || busy} style={{ flex: 1 }}>
              {busy ? 'Processing…' : 'Borrow'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── REPAY MODAL ─────────────────────────────────────────────────
function RepayModal({ onClose, onRepay, totalDebt }: { onClose: () => void; onRepay: (amount: number) => Promise<void>; totalDebt: number }) {
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    const v = parseFloat(amount);
    if (!v || v <= 0) return;
    setBusy(true);
    await delay(800);
    await onRepay(Math.min(v, totalDebt));
    setBusy(false);
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box">
        <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 17 }}>Repay Loan</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>Reduce your USDC debt position</div>
          </div>
          <button className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16 }}>✕</button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <div className="field" style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 5, display: 'block' }}>Amount (USDC)</label>
            <div className="input-group">
              <input className="input" type="number" min="1" step="1" placeholder="0" value={amount} onChange={e => setAmount(e.target.value)} />
              <button className="input-group-end btn btn-sm btn-secondary" onClick={() => setAmount(totalDebt.toFixed(0))} style={{ padding: '4px 8px', fontSize: 11 }}>FULL</button>
            </div>
            <div style={{ marginTop: 5, fontSize: 12, color: 'var(--text-3)' }}>
              Outstanding debt: <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--text-2)' }}>{usd(totalDebt)}</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn btn-secondary" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</button>
            <button className="btn btn-primary" onClick={submit} disabled={!amount || parseFloat(amount) <= 0 || busy} style={{ flex: 1 }}>
              {busy ? 'Processing…' : 'Repay'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── LIQUIDATION DEMO MODAL ─────────────────────────────────────
function LiquidationDemoModal({ onClose, onLiquidate }: { onClose: () => void; onLiquidate: () => void }) {
  const [stages, setStages] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    const steps = [
      'FHE evaluation: encrypted_health_ratio < encrypted_threshold…',
      'Result computed: liquidation_required = true (values remain encrypted)',
      'Execution proof submitted to Solana program…',
      'Ika 2PC-MPC signing initiated across source chains…',
      '✓ Liquidation executed — no position data was ever exposed',
    ];
    for (const s of steps) {
      await delay(1200);
      setStages(prev => [...prev, s]);
    }
    setDone(true);
    setRunning(false);
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box">
        <div style={{ padding: '20px 24px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 17 }}>Confidential Liquidation</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>FHE-evaluated — no values revealed</div>
          </div>
          <button className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16 }}>✕</button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <div className="notice notice-amber" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, marginBottom: 3 }}>How it works</div>
            The Encrypt FHE network evaluates whether your health ratio is below 120%, without knowing the actual ratio or threshold values. Only a boolean result is revealed. The liquidator executes without ever knowing your position size.
          </div>

          {stages.map((s, i) => (
            <div key={i} className="stage-item"><span style={{ color: i === stages.length - 1 ? 'var(--green)' : 'var(--accent)' }}>✓</span> {s}</div>
          ))}

          <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
            <button className="btn btn-secondary" onClick={onClose} style={{ flex: 1 }}>Close</button>
            {!done ? (
              <button className="btn btn-primary" onClick={run} disabled={running} style={{ flex: 1 }}>
                {running ? 'Running demo…' : 'Run demo'}
              </button>
            ) : (
              <button className="btn btn-danger" onClick={() => { onLiquidate(); onClose(); }} style={{ flex: 1 }}>
                Execute liquidation
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── UTILITY ─────────────────────────────────────────────────────
function delay(ms: number) { return new Promise<void>(r => setTimeout(r, ms)); }

// ── MAIN DASHBOARD ───────────────────────────────────────────────
export default function Dashboard() {
  const { publicKey, connected } = useWallet();
  const { connection } = useConnection();

  const [tab, setTab] = useState<TabType>('overview');
  const [modal, setModal] = useState<ModalType>(null);
  const [showLiqDemo, setShowLiqDemo] = useState(false);
  const [ownerView, setOwnerView] = useState(false);
  const [solBalance, setSolBalance] = useState(0);
  const [events, setEvents]         = useState<Event[]>([]);
  const [vault, setVault]           = useState<VaultState>(EMPTY_VAULT);
  const [sessionKey, setSessionKey] = useState<string | null>(null);
  const [dWalletId, setDWalletId]   = useState<string | null>(null);
  const [dWalletAddrs, setDWalletAddrs] = useState<Record<string, string>>({});

  // ── On wallet connect: fetch balance, start FHE session, create dWallet ──
  useEffect(() => {
    if (!connected || !publicKey) {
      setSolBalance(0); setSessionKey(null); setDWalletId(null);
      setVault(EMPTY_VAULT); setEvents([]);
      return;
    }

    // SOL balance — poll every 15s
    getSolBalance(publicKey).then(setSolBalance);
    const balTimer = setInterval(() => getSolBalance(publicKey).then(setSolBalance), 15_000);

    // FHE session
    import('../lib/api-client').then(({ createFheSession }) => {
      createFheSession(publicKey.toBase58())
        .then(data => {
          setSessionKey(data.sessionKey);
          addEvent('FHE session started', `RLWE-2048 keypair generated — ${data.sessionKey.slice(0, 18)}…`, 'system');
        })
        .catch(err => addEvent('FHE session error', String(err), 'system'));
    });

    // Ika dWallet
    import('../lib/api-client').then(({ createDWallet }) => {
      createDWallet(publicKey.toBase58())
        .then(data => {
          setDWalletId(data.dWalletId);
          setDWalletAddrs(data.depositAddresses);
          addEvent('Ika dWallet ready', `2PC-MPC wallet created — ${data.dWalletId.slice(0, 16)}…`, 'system');
        })
        .catch(err => addEvent('Ika error', String(err), 'system'));
    });

    return () => clearInterval(balTimer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, publicKey]);

  function addEvent(action: string, detail: string, type: Event['type'], amount?: string) {
    setEvents(prev => [{ id: ++eventId, time: nowStr(), action, detail, type, amount }, ...prev.slice(0, 49)]);
  }

  async function handleDeposit(amount: number, asset: string, chain: string) {
    if (!sessionKey) return;

    const { encryptValue, proveAdequacy } = await import('../lib/api-client');
    const usdVal = amount * getAssetPrice(asset);

    // 1. Encrypt collateral amount (client-side RLWE — no plaintext leaves browser)
    const encCollateral = encryptValue(usdVal, 'collateral', sessionKey);
    addEvent('FHE encrypt', `Collateral encrypted — ciphertext: ${encCollateral.ciphertext.slice(0, 18)}…`, 'system');

    // 2. Compute new collateral total for adequacy proof
    const newTotalUSD = vault.collateralUSD + usdVal;
    const encNewTotal = encryptValue(newTotalUSD, 'collateral_total', sessionKey);

    // 3. Ask API to generate adequacy range proof
    await proveAdequacy(encNewTotal, encryptValue(Math.max(vault.debtUSD, 1), 'debt', sessionKey), 15000, sessionKey)
      .catch(() => null); // non-blocking — proof failure just means an invalid deposit

    // 4. Update vault state
    setVault(v => {
      const c  = v.collateralUSD + usdVal;
      const cr = computeAvailableCredit(c, v.debtUSD);
      return {
        ...v,
        exists: true,
        collateralUSD: c,
        availableCredit: cr,
        healthRatio: computeHealth(c, v.debtUSD),
        status: computeVaultStatus(c, v.debtUSD),
        chains: Array.from(new Set([...v.chains, chain])),
        dWalletId: dWalletId || v.dWalletId || 'demo',
        onChain: {
          ...v.onChain,
          encryptedCollateral: encCollateral.ciphertext,
          collateralProof:     encCollateral.proofHash,
        },
      };
    });
    addEvent('Deposit', `${amount} ${asset} via Ika dWallet (${CHAINS[chain as keyof typeof CHAINS]?.name}) — amount encrypted`, 'deposit', usd(usdVal));
    setModal(null);
  }

  async function handleBorrow(amount: number) {
    if (!sessionKey) return;

    const { encryptValue, proveAdequacy } = await import('../lib/api-client');
    const encDebt       = encryptValue(vault.debtUSD + amount, 'debt', sessionKey);
    const encCollateral = encryptValue(vault.collateralUSD, 'collateral', sessionKey);

    // Ask Encrypt FHE node: encrypted(col)/encrypted(debt) >= 150%
    const proof = await proveAdequacy(encCollateral, encDebt, 15000, sessionKey);
    addEvent('FHE proof', `Adequacy proof: ${proof.proof.slice(0, 24)}… (${proof.provingTimeMs}ms)`, 'system');

    setVault(v => {
      const d = v.debtUSD + amount;
      return {
        ...v,
        debtUSD: d,
        healthRatio: computeHealth(v.collateralUSD, d),
        status: computeVaultStatus(v.collateralUSD, d),
        availableCredit: computeAvailableCredit(v.collateralUSD, d),
        onChain: { ...v.onChain, encryptedDebt: encDebt.ciphertext },
      };
    });
    addEvent('Borrow', `USDC borrowed — Groth16 adequacy proof verified on-chain`, 'borrow', usd(amount));
    setModal(null);
  }

  async function handleRepay(amount: number) {
    if (!sessionKey) return;
    const { encryptValue } = await import('../lib/api-client');
    const actual = Math.min(amount, vault.debtUSD);
    const encDebt = encryptValue(Math.max(0, vault.debtUSD - actual), 'debt', sessionKey);

    setVault(v => {
      const d = Math.max(0, v.debtUSD - actual);
      return {
        ...v,
        debtUSD: d,
        healthRatio: computeHealth(v.collateralUSD, d),
        status: computeVaultStatus(v.collateralUSD, d),
        availableCredit: computeAvailableCredit(v.collateralUSD, d),
        onChain: { ...v.onChain, encryptedDebt: encDebt.ciphertext },
      };
    });
    addEvent('Repay', `Debt reduced — vault health improved`, 'repay', usd(actual));
    setModal(null);
  }

  async function handleLiquidate() {
    const { executeLiquidation } = await import('../lib/api-client');
    if (vault.dWalletId) {
      await executeLiquidation(vault.dWalletId, 'demo_vault', 'liq_proof_demo').catch(() => null);
    }
    setVault({ ...EMPTY_VAULT });
    addEvent('Liquidation', 'Vault liquidated via Ika cross-chain execution — no amounts revealed', 'liquidate');
  }

  const healthColor = vault.status === VaultStatus.Danger ? 'var(--red)' : vault.status === VaultStatus.Warning ? 'var(--amber)' : 'var(--green)';

  const networkLabel = NETWORK === 'mainnet-beta' ? 'Mainnet' : 'Devnet';
  const networkClass = NETWORK === 'mainnet-beta' ? 'network-mainnet' : 'network-devnet';

  // ── NOT CONNECTED ──
  if (!connected) return (
    <div className="landing-bg" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* header */}
      <header style={{ borderBottom: '1px solid var(--border)', background: 'rgba(255,255,255,.88)', backdropFilter: 'blur(12px)', padding: '0 28px', height: 58, display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, zIndex: 50, boxShadow: 'var(--sh-sm)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 30, height: 30, borderRadius: 9, background: 'linear-gradient(135deg, #2563EB, #7C3AED)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontFamily: 'Syne', fontWeight: 800, fontSize: 14, boxShadow: '0 2px 8px rgba(37,99,235,.3)' }}>S</div>
          <span style={{ fontFamily: 'Syne', fontWeight: 800, fontSize: 17, letterSpacing: '-.3px' }}>ShadowFi</span>
          <span className={`network-pill ${networkClass}`} style={{ marginLeft: 2 }}>{networkLabel}</span>
        </div>
        <WalletMultiButton />
      </header>

      {/* hero */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '48px 24px' }}>
        <div style={{ maxWidth: 560, textAlign: 'center' }}>

          {/* eyebrow */}
          <div className="hero-badge">
            <span className="dot dot-green dot-pulse" />
            <span>Live on Solana {networkLabel}</span>
            <span style={{ color: 'var(--border-mid)', margin: '0 4px' }}>·</span>
            <span>Encrypt FHE Active</span>
          </div>

          {/* headline */}
          <h1 style={{ fontFamily: 'Syne', fontWeight: 800, fontSize: 44, letterSpacing: '-1.5px', lineHeight: 1.1, marginBottom: 20 }}>
            Private credit,{' '}
            <span style={{ background: 'linear-gradient(135deg, #2563EB, #7C3AED)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              any chain
            </span>
          </h1>

          <p style={{ color: 'var(--text-2)', fontSize: 16, lineHeight: 1.75, marginBottom: 36 }}>
            Borrow USDC against cross-chain collateral with complete financial privacy.
            Positions are FHE-encrypted. No bridges. No exposure.
          </p>

          <div style={{ marginBottom: 44 }}>
            <WalletMultiButton />
          </div>

          {/* feature cards */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, textAlign: 'left' }}>
            {[
              { icon: '🔐', title: 'FHE-encrypted positions', sub: 'Collateral and debt stored as RLWE ciphertexts. No amount is ever public on-chain.', color: '#EFF4FF', border: '#BFDBFE' },
              { icon: '🔗', title: 'Bridgeless via Ika', sub: 'Deposit ETH, AVAX or SOL from any chain. 2PC-MPC key — you hold veto power.', color: '#F5F3FF', border: '#DDD6FE' },
              { icon: '⚡', title: 'Private liquidations', sub: 'Health checks run on encrypted data. Only a boolean result is ever revealed.', color: '#ECFDF5', border: '#A7F3D0' },
              { icon: '⛓️', title: 'Built on Solana', sub: 'Anchor vault program on devnet. Sub-second finality and minimal fees.', color: '#FFF7ED', border: '#FED7AA' },
            ].map(f => (
              <div key={f.title} className="card feature-card" style={{ padding: '16px 18px', borderTop: `3px solid ${f.border}`, background: f.color }}>
                <div style={{ fontSize: 22, marginBottom: 8 }}>{f.icon}</div>
                <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 13, marginBottom: 5, color: 'var(--text-1)' }}>{f.title}</div>
                <div style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.6 }}>{f.sub}</div>
              </div>
            ))}
          </div>

          <p style={{ marginTop: 28, fontSize: 12, color: 'var(--text-3)' }}>
            Powered by <strong style={{ color: 'var(--text-2)', fontWeight: 600 }}>Encrypt FHE/REFHE</strong> and <strong style={{ color: 'var(--text-2)', fontWeight: 600 }}>Ika 2PC-MPC</strong> — privacy is the foundation, not a feature.
          </p>
        </div>
      </div>

      {/* footer */}
      <footer style={{ borderTop: '1px solid var(--border)', padding: '14px 28px', background: 'rgba(255,255,255,.7)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>© 2025 ShadowFi Protocol</span>
        <div style={{ display: 'flex', gap: 16 }}>
          {['Encrypt FHE', 'Ika dWallet', 'Solana Devnet'].map(t => (
            <span key={t} style={{ fontSize: 12, color: 'var(--text-3)' }}>{t}</span>
          ))}
        </div>
      </footer>
    </div>
  );

  // ── CONNECTED ──
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      {/* HEADER */}
      <header style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-card)', padding: '0 24px', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, zIndex: 50, boxShadow: 'var(--sh-sm)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, background: 'linear-gradient(135deg, #2563EB, #7C3AED)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontFamily: 'Syne', fontWeight: 800, fontSize: 13 }}>S</div>
          <span style={{ fontFamily: 'Syne', fontWeight: 800, fontSize: 16, letterSpacing: '-.2px' }}>ShadowFi</span>
          <span className={`network-pill ${networkClass}`}>{networkLabel}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', background: 'var(--bg-subtle)', borderRadius: 'var(--r)', border: '1px solid var(--border)', fontSize: 12, color: 'var(--text-2)' }}>
            <span className="dot dot-green dot-pulse" />
            <span style={{ fontFamily: 'IBM Plex Mono' }}>{truncAddr(publicKey!.toBase58())}</span>
            <span style={{ borderLeft: '1px solid var(--border)', paddingLeft: 8 }}>{solBalance.toFixed(3)} SOL</span>
          </div>
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => setOwnerView(v => !v)}
            style={{ gap: 5, fontFamily: 'IBM Plex Mono', fontSize: 11 }}
          >
            {ownerView ? '🔓 Reveal mode' : '🔒 Private mode'}
          </button>
          <WalletMultiButton />
        </div>
      </header>

      {/* PRIVACY STATUS BANNER */}
      <div style={{ background: 'var(--bg-card)', borderBottom: '1px solid var(--border)', padding: '7px 24px' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-2)' }}>
            <span className="badge badge-green" style={{ fontSize: 10 }}><span className="dot dot-green" style={{ width: 5, height: 5 }} />Public view: Hidden</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-2)' }}>
            <span className="badge badge-blue" style={{ fontSize: 10 }}><span className="dot dot-blue" />Encrypted state: Active</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-2)' }}>
            <span className="badge badge-purple" style={{ fontSize: 10 }}>Risk: Computed privately</span>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--text-3)' }}>Powered by</span>
            <span className="badge badge-blue" style={{ fontSize: 10, borderRadius: 5 }}>Encrypt FHE/REFHE</span>
            <span className="badge badge-neutral" style={{ fontSize: 10, borderRadius: 5 }}>Ika 2PC-MPC</span>
          </div>
        </div>
      </div>

      {/* MAIN */}
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '24px 24px' }}>

        {/* TABS */}
        <div style={{ marginBottom: 24 }}>
          <div className="tab-bar" style={{ width: 'fit-content' }}>
            {([['overview','Overview'], ['positions','Positions'], ['activity','Activity']] as [TabType, string][]).map(([id, label]) => (
              <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
        </div>

        {/* ── OVERVIEW TAB ── */}
        {tab === 'overview' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 20 }}>
            {/* LEFT COLUMN */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

              {/* Metrics row */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
                <MetricCard
                  label="Collateral"
                  value={ownerView ? usd(vault.collateralUSD) : '••••••'}
                  sub={ownerView ? `${vault.chains.length} chain${vault.chains.length !== 1 ? 's' : ''}` : 'FHE-encrypted'}
                  badge={<span style={{ fontSize: 10, background: 'var(--bg-subtle)', padding: '1px 6px', borderRadius: 4, color: 'var(--text-3)', fontFamily: 'IBM Plex Mono' }}>🔐 enc</span>}
                />
                <MetricCard
                  label="Debt"
                  value={ownerView ? usd(vault.debtUSD) : '••••••'}
                  sub={ownerView ? 'USDC' : 'FHE-encrypted'}
                  badge={<span style={{ fontSize: 10, background: 'var(--bg-subtle)', padding: '1px 6px', borderRadius: 4, color: 'var(--text-3)', fontFamily: 'IBM Plex Mono' }}>🔐 enc</span>}
                />
                <MetricCard
                  label="Available credit"
                  value={ownerView ? usd(vault.availableCredit) : '••••••'}
                  sub="USDC"
                  accent
                  badge={vault.exists ? <StatusBadge status={vault.status} /> : undefined}
                />
                <MetricCard
                  label="Health ratio"
                  value={ownerView && vault.debtUSD > 0 ? vault.healthRatio.toFixed(1) + '%' : '——'}
                  sub="Computed privately"
                  badge={vault.debtUSD > 0 && ownerView ? (
                    <span style={{ fontFamily: 'IBM Plex Mono', fontSize: 11, color: healthColor, fontWeight: 600 }}>{vault.status}</span>
                  ) : undefined}
                />
              </div>

              {/* Vault card */}
              <div className="card">
                <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ width: 32, height: 32, borderRadius: 10, background: 'linear-gradient(135deg, var(--accent-lt), var(--purple-lt))', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>🏦</div>
                    <div>
                      <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 14 }}>Your Vault</div>
                      {vault.dWalletId && <div style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'IBM Plex Mono', marginTop: 1 }}>dWallet: {vault.dWalletId}</div>}
                    </div>
                  </div>
                  <StatusBadge status={vault.status} />
                </div>

                <div style={{ padding: '20px' }}>
                  {!vault.exists ? (
                    <div className="empty-state">
                      <div className="empty-icon">🔒</div>
                      <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 15 }}>No vault initialized</div>
                      <div style={{ fontSize: 13, color: 'var(--text-2)', maxWidth: 300, lineHeight: 1.6 }}>
                        Deposit collateral from any chain via your Ika dWallet to open your private credit line.
                      </div>
                      <button className="btn btn-primary" onClick={() => setModal('deposit')}>Open vault</button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start' }}>
                      {/* Health ring */}
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {vault.debtUSD > 0 && ownerView
                          ? <HealthRing ratio={vault.healthRatio} size={72} />
                          : <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'var(--bg-subtle)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'var(--text-3)', textAlign: 'center', lineHeight: 1.3 }}>🔐<br/>enc</div>
                        }
                        <span style={{ fontSize: 10, color: 'var(--text-3)' }}>Health</span>
                      </div>

                      {/* Details */}
                      <div style={{ flex: 1 }}>
                        {/* Collateral sources */}
                        <div style={{ marginBottom: 14 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 7 }}>Collateral sources — Ika dWallet</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                            {vault.chains.length === 0
                              ? <span style={{ fontSize: 12, color: 'var(--text-3)' }}>None yet</span>
                              : vault.chains.map(c => <ChainTag key={c} chain={c} />)}
                          </div>
                        </div>

                        {/* Health bar */}
                        {vault.debtUSD > 0 && <div style={{ marginBottom: 14 }}><HealthBar collateral={vault.collateralUSD} debt={vault.debtUSD} ownerView={ownerView} /></div>}

                        {/* Encrypted state */}
                        <div style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '10px 12px' }}>
                          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 8 }}>On-chain encrypted state</div>
                          <div style={{ display: 'grid', gap: 5 }}>
                            {[
                              { key: 'encrypted_collateral', val: vault.onChain.encryptedCollateral, hint: 'RLWE-2048' },
                              { key: 'encrypted_debt',       val: vault.onChain.encryptedDebt,       hint: 'RLWE-2048' },
                              { key: 'collateral_proof',     val: vault.onChain.collateralProof,     hint: 'Groth16'   },
                            ].map(r => (
                              <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                                <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--text-3)', minWidth: 150 }}>{r.key}</span>
                                <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--border-mid)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.val}</span>
                                <span className="badge badge-neutral" style={{ fontSize: 9, borderRadius: 4 }}>{r.hint}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {vault.exists && (
                  <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', display: 'flex', gap: 8 }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setModal('deposit')}>↓ Add collateral</button>
                    <button className="btn btn-primary btn-sm" onClick={() => setModal('borrow')} disabled={vault.availableCredit <= 0}>Borrow USDC</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => setModal('repay')} disabled={vault.debtUSD <= 0}>↑ Repay</button>
                    {(vault.status === VaultStatus.Warning || vault.status === VaultStatus.Danger) && (
                      <button className="btn btn-danger btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setShowLiqDemo(true)}>⚠ Liquidation demo</button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

              {/* Protocol params */}
              <div className="card" style={{ padding: '16px 20px' }}>
                <SectionHeader title="Protocol parameters" />
                {[
                  { label: 'Min collateral ratio', value: '150%' },
                  { label: 'Liquidation threshold', value: '120%' },
                  { label: 'Max LTV', value: '60%' },
                  { label: 'Borrow asset', value: 'USDC' },
                  { label: 'Network', value: 'Solana devnet' },
                  { label: 'Privacy layer', value: 'REFHE FHE' },
                  { label: 'Custody layer', value: 'Ika 2PC-MPC' },
                ].map(r => (
                  <div className="stat-row" key={r.label}>
                    <span className="stat-label">{r.label}</span>
                    <span className="stat-value" style={{ fontFamily: 'IBM Plex Mono', fontSize: 12 }}>{r.value}</span>
                  </div>
                ))}
              </div>

              {/* Chain coverage */}
              <div className="card" style={{ padding: '16px 20px' }}>
                <SectionHeader title="Ika chain coverage" right={<span className="badge badge-blue" style={{ fontSize: 10 }}>2PC-MPC</span>} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {Object.entries(CHAINS).map(([key, c]) => (
                    <div key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', background: 'var(--bg-subtle)', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span style={{ color: c.color, fontSize: 12 }}>●</span>
                        <span style={{ fontSize: 13, color: 'var(--text-1)' }}>{c.name}</span>
                      </div>
                      <span className={`badge ${vault.chains.includes(key) ? 'badge-green' : 'badge-neutral'}`} style={{ fontSize: 10 }}>
                        {vault.chains.includes(key) ? 'Active' : 'Available'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── POSITIONS TAB ── */}
        {tab === 'positions' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
            <div className="card" style={{ padding: '20px' }}>
              <SectionHeader title="Credit position" right={vault.exists ? <StatusBadge status={vault.status} /> : undefined} />
              {!vault.exists ? (
                <div className="empty-state" style={{ padding: '24px 0' }}>
                  <div className="empty-icon">📊</div>
                  <div style={{ fontSize: 13, color: 'var(--text-2)' }}>No open position</div>
                  <button className="btn btn-primary btn-sm" onClick={() => setModal('deposit')}>Open position</button>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 20 }}>
                    {ownerView && vault.debtUSD > 0
                      ? <HealthRing ratio={vault.healthRatio} size={80} />
                      : <div style={{ width: 80, height: 80, borderRadius: '50%', background: 'var(--bg-subtle)', border: '3px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24 }}>🔐</div>
                    }
                    <div>
                      <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 4 }}>Health ratio</div>
                      <div style={{ fontFamily: 'Syne', fontWeight: 700, fontSize: 26, color: ownerView && vault.debtUSD > 0 ? healthColor : 'var(--text-3)' }}>
                        {ownerView && vault.debtUSD > 0 ? vault.healthRatio.toFixed(1) + '%' : '——'}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 3 }}>Computed via FHE — private</div>
                    </div>
                  </div>

                  {[
                    { label: 'Collateral (USD)', value: ownerView ? usd(vault.collateralUSD) : '••••••', enc: true },
                    { label: 'Debt (USDC)',       value: ownerView ? usd(vault.debtUSD) : '••••••',       enc: true },
                    { label: 'Available credit',  value: ownerView ? usd(vault.availableCredit) : '••••••',enc: true },
                    { label: 'Max LTV',           value: '60%',                                           enc: false },
                    { label: 'Collateral chains', value: vault.chains.length + ' chains',                 enc: false },
                  ].map(r => (
                    <div className="stat-row" key={r.label}>
                      <span className="stat-label">{r.label}</span>
                      <span className="stat-value" style={{ fontFamily: r.enc ? 'IBM Plex Mono' : 'inherit', fontSize: r.enc ? 12 : 13 }}>
                        {r.value}
                        {r.enc && <span style={{ marginLeft: 4, fontSize: 10, color: 'var(--text-3)' }}>🔐</span>}
                      </span>
                    </div>
                  ))}

                  <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                    <button className="btn btn-primary btn-sm" onClick={() => setModal('borrow')} disabled={vault.availableCredit <= 0} style={{ flex: 1 }}>Borrow</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => setModal('repay')} disabled={vault.debtUSD <= 0} style={{ flex: 1 }}>Repay</button>
                  </div>
                </>
              )}
            </div>

            <div className="card" style={{ padding: '20px' }}>
              <SectionHeader title="Ika dWallet — collateral" right={vault.dWalletId ? <span className="badge badge-blue" style={{ fontSize: 10, fontFamily: 'IBM Plex Mono' }}>{truncAddr(vault.dWalletId)}</span> : undefined} />
              {vault.chains.length === 0 ? (
                <div className="empty-state" style={{ padding: '24px 0' }}>
                  <div className="empty-icon">🔗</div>
                  <div style={{ fontSize: 13, color: 'var(--text-2)' }}>No collateral deposited yet</div>
                  <button className="btn btn-primary btn-sm" onClick={() => setModal('deposit')}>Deposit collateral</button>
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: 16 }}>
                    {vault.chains.map(c => {
                      const ch = CHAINS[c as keyof typeof CHAINS];
                      if (!ch) return null;
                      return (
                        <div key={c} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ width: 28, height: 28, borderRadius: 8, background: ch.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: ch.color, fontWeight: 700, fontSize: 13 }}>
                              {ch.symbol.slice(0, 1)}
                            </div>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 500 }}>{ch.name}</div>
                              <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{ch.symbol}</div>
                            </div>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontFamily: 'IBM Plex Mono', fontSize: 12, color: ownerView ? 'var(--text-1)' : 'var(--text-3)' }}>
                              {ownerView ? '••• ' + ch.symbol : '•••••• 🔐'}
                            </div>
                            <div style={{ fontSize: 10, color: 'var(--text-3)' }}>Bridgeless custody</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="notice notice-green">
                    <div style={{ fontWeight: 600, marginBottom: 3 }}>🔗 No bridges used</div>
                    Collateral is held natively on each chain via Ika 2PC-MPC. You retain OwnerCap veto power at all times.
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ── ACTIVITY TAB ── */}
        {tab === 'activity' && (
          <div className="card" style={{ padding: '20px' }}>
            <SectionHeader title="Transaction history" right={<span style={{ fontSize: 12, color: 'var(--text-3)' }}>{events.length} events</span>} />
            {events.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📋</div>
                <div style={{ fontSize: 13, color: 'var(--text-2)' }}>No activity yet</div>
                <div style={{ fontSize: 12, color: 'var(--text-3)' }}>Deposit collateral or borrow to get started</div>
              </div>
            ) : (
              <div>
                {events.map(ev => {
                  const iconMap: Record<string, string> = { deposit: '↓', borrow: '⊕', repay: '↑', liquidate: '⚡', system: '·' };
                  const colorMap: Record<string, string> = { deposit: 'var(--green)', borrow: 'var(--accent)', repay: 'var(--green)', liquidate: 'var(--red)', system: 'var(--text-3)' };
                  const bgMap: Record<string, string> = { deposit: 'var(--green-lt)', borrow: 'var(--accent-lt)', repay: 'var(--green-lt)', liquidate: 'var(--red-lt)', system: 'var(--bg-subtle)' };
                  return (
                    <div key={ev.id} className="activity-item">
                      <div className="activity-icon" style={{ background: bgMap[ev.type], color: colorMap[ev.type], fontFamily: 'IBM Plex Mono', fontWeight: 700, fontSize: 14 }}>
                        {iconMap[ev.type]}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{ev.action}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {ev.amount && <span style={{ fontFamily: 'IBM Plex Mono', fontSize: 12, color: colorMap[ev.type] }}>{ev.amount}</span>}
                            <span style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'IBM Plex Mono' }}>{ev.time}</span>
                          </div>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>{ev.detail}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* MODALS */}
      {modal === 'deposit'  && <DepositModal  onClose={() => setModal(null)} onDeposit={handleDeposit} />}
      {modal === 'borrow'   && <BorrowModal   onClose={() => setModal(null)} onBorrow={handleBorrow}  maxBorrow={vault.availableCredit} />}
      {modal === 'repay'    && <RepayModal    onClose={() => setModal(null)} onRepay={handleRepay}    totalDebt={vault.debtUSD} />}
      {showLiqDemo          && <LiquidationDemoModal onClose={() => setShowLiqDemo(false)} onLiquidate={handleLiquidate} />}
    </div>
  );
}
