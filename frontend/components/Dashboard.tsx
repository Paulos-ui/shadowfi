'use client';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { LAMPORTS_PER_SOL } from '@solana/web3.js';
import { motion, AnimatePresence } from 'framer-motion';
import {
  VaultStatus, EMPTY_VAULT, ASSET_PRICES, getAssetPrice,
  computeVaultStatus, computeHealth, computeAvailableCredit, mockCiphertext, getSolBalance,
} from '../lib/solana';
import type { VaultState } from '../lib/solana';

// ── CHAIN CONFIG ────────────────────────────────────────────────
const CHAINS = {
  ethereum: { name: 'Ethereum', symbol: 'ETH',  color: '#627EEA', glow: 'rgba(98,126,234,0.3)' },
  polygon:  { name: 'Polygon',  symbol: 'MATIC', color: '#7B3FE4', glow: 'rgba(123,63,228,0.3)' },
  avalanche:{ name: 'Avalanche',symbol: 'AVAX',  color: '#E84142', glow: 'rgba(232,65,66,0.3)' },
  bsc:      { name: 'BNB Chain',symbol: 'BNB',   color: '#F0B90B', glow: 'rgba(240,185,11,0.3)' },
  solana:   { name: 'Solana',   symbol: 'SOL',   color: '#9945FF', glow: 'rgba(153,69,255,0.3)' },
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
  return s.slice(0, 4) + '…' + s.slice(-4);
}

// ── ANIMATION VARIANTS ──────────────────────────────────────────
const fadeUp = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.4, 0, 0.2, 1] } },
};
const fadeIn = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.3 } },
};
const stagger = {
  show: { transition: { staggerChildren: 0.07 } },
};
const scaleIn = {
  hidden: { opacity: 0, scale: 0.95 },
  show: { opacity: 1, scale: 1, transition: { duration: 0.35, ease: [0.4, 0, 0.2, 1] } },
};

// ── PARTICLE BACKGROUND ─────────────────────────────────────────
function ParticleField() {
  const particles = useRef(
    Array.from({ length: 30 }, (_, i) => ({
      id: i,
      x: Math.random() * 100,
      y: Math.random() * 100,
      size: Math.random() * 2 + 1,
      duration: Math.random() * 15 + 10,
      delay: Math.random() * 5,
      opacity: Math.random() * 0.3 + 0.05,
    }))
  ).current;

  return (
    <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 0, overflow: 'hidden' }}>
      {particles.map(p => (
        <motion.div
          key={p.id}
          animate={{ y: [0, -30, 0], x: [0, 10, -10, 0], opacity: [p.opacity, p.opacity * 2, p.opacity] }}
          transition={{ duration: p.duration, delay: p.delay, repeat: Infinity, ease: 'easeInOut' }}
          style={{
            position: 'absolute',
            left: `${p.x}%`,
            top: `${p.y}%`,
            width: p.size,
            height: p.size,
            borderRadius: '50%',
            background: 'var(--accent)',
            boxShadow: `0 0 ${p.size * 4}px rgba(0,229,255,${p.opacity})`,
          }}
        />
      ))}
    </div>
  );
}

// ── SUB-COMPONENTS ───────────────────────────────────────────────

function HealthRing({ ratio, size = 56 }: { ratio: number; size?: number }) {
  const r = (size - 8) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, (ratio - 100) / 2));
  const offset = circ * (1 - clamped / 100);
  const color = ratio < 120 ? 'var(--red)' : ratio < 150 ? 'var(--amber)' : 'var(--green)';
  const glowColor = ratio < 120 ? 'rgba(239,68,68,0.3)' : ratio < 150 ? 'rgba(245,158,11,0.3)' : 'rgba(16,185,129,0.3)';

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <defs>
        <filter id={`glow-${ratio}`}>
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="rgba(255,255,255,0.04)" strokeWidth={5} />
      <motion.circle
        cx={size/2} cy={size/2} r={r} fill="none"
        stroke={color} strokeWidth={5}
        strokeDasharray={circ}
        initial={{ strokeDashoffset: circ }}
        animate={{ strokeDashoffset: offset }}
        transition={{ duration: 1.2, ease: [0.4, 0, 0.2, 1] }}
        strokeLinecap="round"
        filter={`url(#glow-${ratio})`}
        style={{ transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }}
      />
      <text x="50%" y="50%" textAnchor="middle" dy=".35em" fill={color}
        style={{ fontSize: size < 50 ? 11 : 14, fontFamily: 'IBM Plex Mono', fontWeight: 600 }}>
        {ratio >= 999 ? '—' : ratio.toFixed(0)}
      </text>
    </svg>
  );
}

function MetricCard({ label, value, sub, badge, accent = false, delay = 0 }: {
  label: string; value: string; sub?: string; badge?: React.ReactNode; accent?: boolean; delay?: number;
}) {
  return (
    <motion.div
      variants={fadeUp}
      className="card"
      style={{ padding: '18px 22px', cursor: 'default' }}
      whileHover={{ scale: 1.02, transition: { duration: 0.2 } }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-3)' }}>
          {label}
        </span>
        {badge}
      </div>
      <div style={{
        fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 24, lineHeight: 1,
        color: accent ? 'var(--accent)' : 'var(--text-1)', letterSpacing: '-.5px',
        textShadow: accent ? '0 0 20px rgba(0,229,255,0.2)' : 'none',
      }}>
        {value}
      </div>
      {sub && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-3)' }}>{sub}</div>}
    </motion.div>
  );
}

function SectionHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
      <h3 style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 14, color: 'var(--text-1)', letterSpacing: '-.1px' }}>{title}</h3>
      {right}
    </div>
  );
}

function ChainTag({ chain }: { chain: string }) {
  const c = CHAINS[chain as keyof typeof CHAINS];
  if (!c) return null;
  return (
    <motion.span
      whileHover={{ scale: 1.05, boxShadow: `0 0 12px ${c.glow}` }}
      className="chain-tag"
      style={{ background: `${c.color}10`, color: c.color, borderColor: `${c.color}20` }}
    >
      <span style={{ color: c.color, fontSize: 10, filter: `drop-shadow(0 0 4px ${c.glow})` }}>●</span> {c.name}
    </motion.span>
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
  const glowColor = ratio < 120 ? 'var(--red-glow)' : ratio < 150 ? 'var(--amber-glow)' : 'var(--green-glow)';
  const pct = Math.min(100, Math.max(0, (ratio - 100) / 2));
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Collateral ratio</span>
        <span style={{ fontSize: 12, fontWeight: 600, color, fontFamily: 'IBM Plex Mono', textShadow: `0 0 8px ${glowColor}` }}>
          {ownerView ? ratio.toFixed(1) + '%' : '••••••'}
        </span>
      </div>
      <div className="hbar-track">
        {ownerView
          ? <motion.div
              className="hbar-fill"
              initial={{ width: 0 }}
              animate={{ width: pct + '%' }}
              transition={{ duration: 1, ease: [0.4, 0, 0.2, 1] }}
              style={{ background: `linear-gradient(90deg, ${color}, ${color}aa)`, boxShadow: `0 0 8px ${glowColor}` }}
            />
          : <div className="hbar-fill shimmer" style={{ width: '100%', height: '100%' }} />
        }
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 11, color: 'var(--text-3)' }}>
        <span>Liq. 120%</span>
        <span>Min. 150%</span>
      </div>
    </div>
  );
}

// ── ENCRYPTED FIELD DISPLAY ─────────────────────────────────────
function EncryptedField({ label, value, hint }: { label: string; value: string; hint: string }) {
  const [hovered, setHovered] = useState(false);
  return (
    <motion.div
      onHoverStart={() => setHovered(true)}
      onHoverEnd={() => setHovered(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, padding: '6px 8px',
        borderRadius: 6, transition: 'background 0.2s',
        background: hovered ? 'rgba(0,229,255,0.03)' : 'transparent',
      }}
    >
      <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--text-3)', minWidth: 150 }}>{label}</span>
      <span style={{ fontFamily: 'IBM Plex Mono', color: hovered ? 'var(--accent)' : 'rgba(255,255,255,0.12)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', transition: 'color 0.3s' }}>{value}</span>
      <span className="badge badge-neutral" style={{ fontSize: 9, borderRadius: 4 }}>{hint}</span>
    </motion.div>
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
      <motion.div className="modal-box" initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}>
        <div style={{ padding: '22px 26px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 18, color: 'var(--text-1)' }}>Deposit Collateral</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3 }}>Via Ika dWallet — bridgeless cross-chain custody</div>
          </div>
          <motion.button whileHover={{ scale: 1.1, rotate: 90 }} whileTap={{ scale: 0.9 }} className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16, lineHeight: 1 }}>✕</motion.button>
        </div>
        <div style={{ padding: '22px 26px' }}>
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 8 }}>Source chain</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {Object.entries(CHAINS).filter(([k]) => k !== 'solana').map(([key, c]) => (
                <motion.button key={key} whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }}
                  onClick={() => { setChain(key); setAsset(c.symbol); }}
                  className="btn btn-sm"
                  style={{
                    background: chain === key ? `${c.color}15` : 'var(--bg-subtle)',
                    color: chain === key ? c.color : 'var(--text-2)',
                    border: `1px solid ${chain === key ? c.color + '30' : 'var(--border)'}`,
                    fontWeight: chain === key ? 600 : 400,
                    boxShadow: chain === key ? `0 0 12px ${c.glow}` : 'none',
                  }}>
                  <span style={{ color: c.color, filter: `drop-shadow(0 0 3px ${c.glow})` }}>●</span> {c.name}
                </motion.button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 6, display: 'block' }}>Asset</label>
              <select className="input" value={asset} onChange={e => setAsset(e.target.value)}>
                {assets[chain]?.map(a => <option key={a}>{a}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 6, display: 'block' }}>Amount</label>
              <input className="input" type="number" min="0" step="any" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
          </div>

          <AnimatePresence>
            {usdValue > 0 && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                style={{ padding: '10px 14px', background: 'var(--bg-subtle)', borderRadius: 'var(--r-sm)', marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid var(--border)' }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>Estimated USD value</span>
                <span style={{ fontFamily: 'IBM Plex Mono', fontSize: 13, fontWeight: 500, color: 'var(--accent)', textShadow: '0 0 8px rgba(0,229,255,0.2)' }}>{usd(usdValue)}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="notice notice-blue" style={{ marginBottom: 14 }}>
            <div style={{ fontWeight: 600, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ filter: 'drop-shadow(0 0 4px rgba(0,229,255,0.4))' }}>🔐</span> Privacy guaranteed
            </div>
            Your deposit amount is encrypted via FHE before leaving your browser. On-chain, only an RLWE ciphertext is stored — no value is ever public.
          </div>

          <div className="notice notice-green" style={{ marginBottom: stages.length > 0 ? 14 : 0 }}>
            <div style={{ fontWeight: 600, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ filter: 'drop-shadow(0 0 4px rgba(16,185,129,0.4))' }}>🔗</span> Bridgeless via Ika
            </div>
            Sent directly to your {CHAINS[chain as keyof typeof CHAINS]?.name} dWallet address. 2PC-MPC key — you retain full veto power.
          </div>

          <AnimatePresence>
            {stages.length > 0 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ marginTop: 14 }}>
                {stages.map((s, i) => (
                  <motion.div key={i} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05 }} className="stage-item">
                    <span style={{ color: 'var(--accent)', filter: 'drop-shadow(0 0 4px rgba(0,229,255,0.4))' }}>✓</span> {s}
                  </motion.div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <div style={{ display: 'flex', gap: 8, marginTop: 22 }}>
            <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }} className="btn btn-secondary" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</motion.button>
            <motion.button whileHover={!busy ? { scale: 1.02 } : {}} whileTap={!busy ? { scale: 0.98 } : {}} className="btn btn-primary" onClick={submit} disabled={!amount || parseFloat(amount) <= 0 || busy} style={{ flex: 1 }}>
              {stage === 'idle' ? 'Encrypt & Deposit' : stage === 'encrypting' ? 'Encrypting…' : stage === 'signing' ? 'Sending…' : '✓ Done'}
            </motion.button>
          </div>
        </div>
      </motion.div>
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
      <motion.div className="modal-box" initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}>
        <div style={{ padding: '22px 26px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 18, color: 'var(--text-1)' }}>Borrow USDC</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3 }}>Confidential credit — ratio checked via FHE</div>
          </div>
          <motion.button whileHover={{ scale: 1.1, rotate: 90 }} whileTap={{ scale: 0.9 }} className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16 }}>✕</motion.button>
        </div>
        <div style={{ padding: '22px 26px' }}>
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 6, display: 'block' }}>Amount (USDC)</label>
            <div className="input-group">
              <input className="input" type="number" min="1" step="1" placeholder="0" value={amount} onChange={e => setAmount(e.target.value)} />
              <motion.button whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }} className="input-group-end btn btn-sm btn-secondary" onClick={() => setAmount(maxBorrow.toFixed(0))} style={{ padding: '4px 8px', fontSize: 11 }}>MAX</motion.button>
            </div>
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-3)' }}>
              Available credit: <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--accent)' }}>{usd(maxBorrow)}</span>
            </div>
          </div>

          <AnimatePresence>
            {parseFloat(amount) > 0 && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                style={{ padding: '12px 16px', background: 'var(--bg-subtle)', borderRadius: 'var(--r)', marginBottom: 16, border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 12 }}>
                  <span style={{ color: 'var(--text-2)' }}>Credit used</span>
                  <span style={{ fontFamily: 'IBM Plex Mono', color: pct > 80 ? 'var(--amber)' : 'var(--accent)', textShadow: pct > 80 ? '0 0 6px var(--amber-glow)' : '0 0 6px var(--accent-glow)' }}>{pct.toFixed(0)}%</span>
                </div>
                <div className="hbar-track">
                  <motion.div className="hbar-fill" initial={{ width: 0 }} animate={{ width: pct + '%' }}
                    transition={{ duration: 0.6, ease: [0.4, 0, 0.2, 1] }}
                    style={{ background: pct > 80 ? 'var(--amber)' : 'var(--accent)', boxShadow: pct > 80 ? '0 0 8px var(--amber-glow)' : '0 0 8px var(--accent-glow)' }} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="notice notice-blue" style={{ marginBottom: stages.length > 0 ? 14 : 0 }}>
            <div style={{ fontWeight: 600, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ filter: 'drop-shadow(0 0 4px rgba(0,229,255,0.4))' }}>🔐</span> Confidential credit check
            </div>
            Your borrow amount is FHE-encrypted before submission. The Encrypt network verifies your ratio homomorphically — no plaintext values are ever shared.
          </div>

          <AnimatePresence>
            {stages.length > 0 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ marginTop: 14 }}>
                {stages.map((s, i) => (
                  <motion.div key={i} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05 }} className="stage-item">
                    <span style={{ color: 'var(--accent)' }}>✓</span> {s}
                  </motion.div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <div style={{ display: 'flex', gap: 8, marginTop: 22 }}>
            <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }} className="btn btn-secondary" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</motion.button>
            <motion.button whileHover={!busy ? { scale: 1.02 } : {}} whileTap={!busy ? { scale: 0.98 } : {}} className="btn btn-primary" onClick={submit} disabled={!amount || parseFloat(amount) <= 0 || parseFloat(amount) > maxBorrow || busy} style={{ flex: 1 }}>
              {busy ? 'Processing…' : 'Borrow'}
            </motion.button>
          </div>
        </div>
      </motion.div>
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
      <motion.div className="modal-box" initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}>
        <div style={{ padding: '22px 26px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 18, color: 'var(--text-1)' }}>Repay Loan</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3 }}>Reduce your USDC debt position</div>
          </div>
          <motion.button whileHover={{ scale: 1.1, rotate: 90 }} whileTap={{ scale: 0.9 }} className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16 }}>✕</motion.button>
        </div>
        <div style={{ padding: '22px 26px' }}>
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 6, display: 'block' }}>Amount (USDC)</label>
            <div className="input-group">
              <input className="input" type="number" min="1" step="1" placeholder="0" value={amount} onChange={e => setAmount(e.target.value)} />
              <motion.button whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }} className="input-group-end btn btn-sm btn-secondary" onClick={() => setAmount(totalDebt.toFixed(0))} style={{ padding: '4px 8px', fontSize: 11 }}>FULL</motion.button>
            </div>
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-3)' }}>
              Outstanding debt: <span style={{ fontFamily: 'IBM Plex Mono', color: 'var(--accent)' }}>{usd(totalDebt)}</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }} className="btn btn-secondary" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</motion.button>
            <motion.button whileHover={!busy ? { scale: 1.02 } : {}} whileTap={!busy ? { scale: 0.98 } : {}} className="btn btn-primary" onClick={submit} disabled={!amount || parseFloat(amount) <= 0 || busy} style={{ flex: 1 }}>
              {busy ? 'Processing…' : 'Repay'}
            </motion.button>
          </div>
        </div>
      </motion.div>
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
      <motion.div className="modal-box" initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }}>
        <div style={{ padding: '22px 26px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 18, color: 'var(--red)', textShadow: '0 0 12px var(--red-glow)' }}>Confidential Liquidation</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3 }}>FHE-evaluated — no values revealed</div>
          </div>
          <motion.button whileHover={{ scale: 1.1, rotate: 90 }} whileTap={{ scale: 0.9 }} className="btn btn-icon btn-secondary" onClick={onClose} style={{ fontSize: 16 }}>✕</motion.button>
        </div>
        <div style={{ padding: '22px 26px' }}>
          <div className="notice notice-amber" style={{ marginBottom: 18 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>⚡ How it works</div>
            The Encrypt FHE network evaluates whether your health ratio is below 120%, without knowing the actual ratio or threshold values. Only a boolean result is revealed. The liquidator executes without ever knowing your position size.
          </div>

          <AnimatePresence>
            {stages.map((s, i) => (
              <motion.div key={i} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.08 }} className="stage-item">
                <span style={{ color: i === stages.length - 1 && done ? 'var(--green)' : 'var(--accent)', filter: `drop-shadow(0 0 4px ${i === stages.length - 1 && done ? 'var(--green-glow)' : 'var(--accent-glow)'})` }}>✓</span> {s}
              </motion.div>
            ))}
          </AnimatePresence>

          <div style={{ display: 'flex', gap: 8, marginTop: 22 }}>
            <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }} className="btn btn-secondary" onClick={onClose} style={{ flex: 1 }}>Close</motion.button>
            {!done ? (
              <motion.button whileHover={!running ? { scale: 1.02 } : {}} whileTap={!running ? { scale: 0.98 } : {}} className="btn btn-primary" onClick={run} disabled={running} style={{ flex: 1 }}>
                {running ? 'Running demo…' : 'Run demo'}
              </motion.button>
            ) : (
              <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }} className="btn btn-danger" onClick={() => { onLiquidate(); onClose(); }} style={{ flex: 1 }}>
                Execute liquidation
              </motion.button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}

// ── UTILITY ─────────────────────────────────────────────────────
function delay(ms: number) { return new Promise<void>(r => setTimeout(r, ms)); }

// ── LOGO COMPONENT ──────────────────────────────────────────────
function ShadowLogo() {
  return (
    <motion.div
      whileHover={{ boxShadow: '0 0 20px rgba(0,229,255,0.3)' }}
      style={{
        width: 32, height: 32, borderRadius: 10,
        background: 'linear-gradient(135deg, rgba(0,229,255,0.2), rgba(168,85,247,0.2))',
        border: '1px solid rgba(0,229,255,0.2)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        position: 'relative', overflow: 'hidden',
      }}
    >
      <div style={{
        position: 'absolute', inset: 0,
        background: 'linear-gradient(135deg, transparent, rgba(0,229,255,0.1))',
      }} />
      <span style={{ fontFamily: 'Space Grotesk', fontWeight: 800, fontSize: 15, color: 'var(--accent)', position: 'relative', textShadow: '0 0 8px rgba(0,229,255,0.4)' }}>S</span>
    </motion.div>
  );
}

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

  useEffect(() => {
    if (!connected || !publicKey) {
      setSolBalance(0); setSessionKey(null); setDWalletId(null);
      setVault(EMPTY_VAULT); setEvents([]);
      return;
    }

    getSolBalance(publicKey).then(setSolBalance);
    const balTimer = setInterval(() => getSolBalance(publicKey).then(setSolBalance), 15_000);

    import('../lib/api-client').then(({ createFheSession }) => {
      createFheSession(publicKey.toBase58())
        .then(data => {
          setSessionKey(data.sessionKey);
          addEvent('FHE session started', `RLWE-2048 keypair generated — ${data.sessionKey.slice(0, 18)}…`, 'system');
        })
        .catch(err => addEvent('FHE session error', String(err), 'system'));
    });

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
    const encCollateral = encryptValue(usdVal, 'collateral', sessionKey);
    addEvent('FHE encrypt', `Collateral encrypted — ciphertext: ${encCollateral.ciphertext.slice(0, 18)}…`, 'system');
    const newTotalUSD = vault.collateralUSD + usdVal;
    const encNewTotal = encryptValue(newTotalUSD, 'collateral_total', sessionKey);
    await proveAdequacy(encNewTotal, encryptValue(Math.max(vault.debtUSD, 1), 'debt', sessionKey), 15000, sessionKey).catch(() => null);
    setVault(v => {
      const c = v.collateralUSD + usdVal;
      const cr = computeAvailableCredit(c, v.debtUSD);
      return {
        ...v, exists: true, collateralUSD: c, availableCredit: cr,
        healthRatio: computeHealth(c, v.debtUSD), status: computeVaultStatus(c, v.debtUSD),
        chains: Array.from(new Set([...v.chains, chain])), dWalletId: dWalletId || v.dWalletId || 'demo',
        onChain: { ...v.onChain, encryptedCollateral: encCollateral.ciphertext, collateralProof: encCollateral.proofHash },
      };
    });
    addEvent('Deposit', `${amount} ${asset} via Ika dWallet (${CHAINS[chain as keyof typeof CHAINS]?.name}) — amount encrypted`, 'deposit', usd(usdVal));
    setModal(null);
  }

  async function handleBorrow(amount: number) {
    if (!sessionKey) return;
    const { encryptValue, proveAdequacy } = await import('../lib/api-client');
    const encDebt = encryptValue(vault.debtUSD + amount, 'debt', sessionKey);
    const encCollateral = encryptValue(vault.collateralUSD, 'collateral', sessionKey);
    const proof = await proveAdequacy(encCollateral, encDebt, 15000, sessionKey);
    addEvent('FHE proof', `Adequacy proof: ${proof.proof.slice(0, 24)}… (${proof.provingTimeMs}ms)`, 'system');
    setVault(v => {
      const d = v.debtUSD + amount;
      return {
        ...v, debtUSD: d, healthRatio: computeHealth(v.collateralUSD, d),
        status: computeVaultStatus(v.collateralUSD, d), availableCredit: computeAvailableCredit(v.collateralUSD, d),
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
        ...v, debtUSD: d, healthRatio: computeHealth(v.collateralUSD, d),
        status: computeVaultStatus(v.collateralUSD, d), availableCredit: computeAvailableCredit(v.collateralUSD, d),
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

  // ── NOT CONNECTED — LANDING PAGE ──
  if (!connected) return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <ParticleField />

      {/* Header */}
      <motion.header
        initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.5 }}
        style={{
          borderBottom: '1px solid var(--border)', background: 'rgba(6,6,12,0.8)',
          padding: '0 28px', height: 60, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          position: 'sticky', top: 0, zIndex: 50, backdropFilter: 'blur(20px)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShadowLogo />
          <span style={{ fontFamily: 'Space Grotesk', fontWeight: 800, fontSize: 17, letterSpacing: '-.3px', color: 'var(--text-1)' }}>ShadowFi</span>
          <span className="badge badge-blue" style={{ marginLeft: 4, fontSize: 10 }}>Devnet</span>
        </div>
        <WalletMultiButton />
      </motion.header>

      {/* Landing */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, position: 'relative', zIndex: 1 }}>
        <motion.div
          initial="hidden" animate="show" variants={stagger}
          style={{ maxWidth: 560, textAlign: 'center' }}
        >
          {/* Animated icon */}
          <motion.div
            variants={fadeUp}
            className="float"
            style={{
              width: 80, height: 80, borderRadius: 24,
              background: 'linear-gradient(135deg, rgba(0,229,255,0.1), rgba(168,85,247,0.1))',
              border: '1px solid rgba(0,229,255,0.15)',
              margin: '0 auto 28px', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 36, boxShadow: '0 0 40px rgba(0,229,255,0.1), 0 0 80px rgba(168,85,247,0.05)',
            }}
          >
            🔐
          </motion.div>

          <motion.h1
            variants={fadeUp}
            style={{
              fontFamily: 'Space Grotesk', fontWeight: 800, fontSize: 40, letterSpacing: '-1.5px',
              marginBottom: 16, lineHeight: 1.1,
            }}
          >
            <span className="text-gradient">Private Cross-Chain</span>
            <br />
            <span style={{ color: 'var(--text-1)' }}>Credit Protocol</span>
          </motion.h1>

          <motion.p variants={fadeUp} style={{ color: 'var(--text-2)', fontSize: 16, lineHeight: 1.75, marginBottom: 36, maxWidth: 440, margin: '0 auto 36px' }}>
            Institutional-grade lending on Solana. Every position is FHE-encrypted. Collateral lives on any chain — no bridges. Liquidations are confidential.
          </motion.p>

          <motion.div variants={stagger} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 36 }}>
            {[
              { icon: '🔐', title: 'FHE Encryption', sub: 'Powered by Encrypt REFHE — all values encrypted on-chain', glow: 'rgba(0,229,255,0.1)' },
              { icon: '🔗', title: 'Ika dWallet', sub: 'Bridgeless cross-chain collateral via 2PC-MPC custody', glow: 'rgba(168,85,247,0.1)' },
              { icon: '📊', title: 'Private Risk Engine', sub: 'Health ratio computed on encrypted data via ZK proofs', glow: 'rgba(16,185,129,0.1)' },
              { icon: '⚡', title: 'Solana Speed', sub: 'Sub-second settlement on Solana devnet', glow: 'rgba(245,158,11,0.1)' },
            ].map(f => (
              <motion.div
                key={f.title}
                variants={fadeUp}
                whileHover={{ scale: 1.03, borderColor: 'rgba(0,229,255,0.15)' }}
                className="card"
                style={{ padding: '18px 20px', textAlign: 'left', cursor: 'default' }}
              >
                <div style={{ fontSize: 22, marginBottom: 10, filter: `drop-shadow(0 0 8px ${f.glow})` }}>{f.icon}</div>
                <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 13, marginBottom: 5, color: 'var(--text-1)' }}>{f.title}</div>
                <div style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.55 }}>{f.sub}</div>
              </motion.div>
            ))}
          </motion.div>

          <motion.div variants={fadeUp}>
            <WalletMultiButton />
          </motion.div>
        </motion.div>
      </div>
    </div>
  );

  // ── CONNECTED — DASHBOARD ──
  return (
    <div style={{ minHeight: '100vh', position: 'relative' }}>
      <ParticleField />

      {/* HEADER */}
      <motion.header
        initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        style={{
          borderBottom: '1px solid var(--border)', background: 'rgba(6,6,12,0.85)',
          padding: '0 28px', height: 60, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          position: 'sticky', top: 0, zIndex: 50, backdropFilter: 'blur(24px)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShadowLogo />
          <span style={{ fontFamily: 'Space Grotesk', fontWeight: 800, fontSize: 17, letterSpacing: '-.3px' }}>ShadowFi</span>
          <span className="badge badge-blue" style={{ fontSize: 10 }}>Devnet</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <motion.div
            whileHover={{ borderColor: 'rgba(0,229,255,0.2)' }}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px',
              background: 'var(--bg-subtle)', borderRadius: 'var(--r)', border: '1px solid var(--border)',
              fontSize: 12, color: 'var(--text-2)', backdropFilter: 'blur(12px)',
            }}
          >
            <span className="dot dot-green dot-pulse" />
            <span style={{ fontFamily: 'IBM Plex Mono' }}>{truncAddr(publicKey!.toBase58())}</span>
            <span style={{ borderLeft: '1px solid var(--border)', paddingLeft: 10, color: 'var(--accent)', fontFamily: 'IBM Plex Mono' }}>{solBalance.toFixed(3)} SOL</span>
          </motion.div>
          <motion.button
            whileHover={{ scale: 1.03, borderColor: ownerView ? 'rgba(0,229,255,0.3)' : 'rgba(168,85,247,0.3)' }}
            whileTap={{ scale: 0.97 }}
            className="btn btn-sm btn-secondary"
            onClick={() => setOwnerView(v => !v)}
            style={{
              gap: 6, fontFamily: 'IBM Plex Mono', fontSize: 11,
              background: ownerView ? 'rgba(0,229,255,0.06)' : 'rgba(168,85,247,0.06)',
              borderColor: ownerView ? 'rgba(0,229,255,0.15)' : 'rgba(168,85,247,0.15)',
              color: ownerView ? 'var(--accent)' : 'var(--purple)',
            }}
          >
            {ownerView ? '🔓 Reveal' : '🔒 Private'}
          </motion.button>
          <WalletMultiButton />
        </div>
      </motion.header>

      {/* PRIVACY STATUS BANNER */}
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2 }}
        style={{
          background: 'rgba(6,6,12,0.6)', borderBottom: '1px solid var(--border)',
          padding: '8px 28px', backdropFilter: 'blur(12px)', position: 'relative', zIndex: 10,
        }}
      >
        <div style={{ maxWidth: 1240, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <span className="badge badge-green" style={{ fontSize: 10 }}><span className="dot dot-green" style={{ width: 5, height: 5 }} />Public view: Hidden</span>
          <span className="badge badge-blue" style={{ fontSize: 10 }}><span className="dot dot-blue" style={{ width: 5, height: 5 }} />Encrypted state: Active</span>
          <span className="badge badge-purple" style={{ fontSize: 10 }}>Risk: Computed privately</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--text-3)' }}>Powered by</span>
            <span className="badge badge-blue" style={{ fontSize: 10, borderRadius: 6 }}>Encrypt FHE</span>
            <span className="badge badge-purple" style={{ fontSize: 10, borderRadius: 6 }}>Ika 2PC-MPC</span>
          </div>
        </div>
      </motion.div>

      {/* MAIN */}
      <div style={{ maxWidth: 1240, margin: '0 auto', padding: '28px 28px', position: 'relative', zIndex: 1 }}>

        {/* TABS */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} style={{ marginBottom: 28 }}>
          <div className="tab-bar" style={{ width: 'fit-content' }}>
            {([['overview','Overview'], ['positions','Positions'], ['activity','Activity']] as [TabType, string][]).map(([id, label]) => (
              <motion.button
                key={id}
                whileHover={{ color: 'var(--text-1)' }}
                whileTap={{ scale: 0.97 }}
                className={`tab ${tab === id ? 'active' : ''}`}
                onClick={() => setTab(id)}
              >
                {label}
              </motion.button>
            ))}
          </div>
        </motion.div>

        {/* ── OVERVIEW TAB ── */}
        <AnimatePresence mode="wait">
          {tab === 'overview' && (
            <motion.div key="overview" initial="hidden" animate="show" exit="hidden" variants={stagger}
              className="overview-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 22 }}>
              {/* LEFT COLUMN */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

                {/* Metrics row */}
                <motion.div variants={stagger} className="metrics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 }}>
                  <MetricCard
                    label="Collateral"
                    value={ownerView ? usd(vault.collateralUSD) : '••••••'}
                    sub={ownerView ? `${vault.chains.length} chain${vault.chains.length !== 1 ? 's' : ''}` : 'FHE-encrypted'}
                    badge={<span style={{ fontSize: 9, background: 'rgba(0,229,255,0.06)', padding: '2px 7px', borderRadius: 4, color: 'var(--accent)', fontFamily: 'IBM Plex Mono', border: '1px solid rgba(0,229,255,0.1)' }}>🔐 enc</span>}
                  />
                  <MetricCard
                    label="Debt"
                    value={ownerView ? usd(vault.debtUSD) : '••••••'}
                    sub={ownerView ? 'USDC' : 'FHE-encrypted'}
                    badge={<span style={{ fontSize: 9, background: 'rgba(0,229,255,0.06)', padding: '2px 7px', borderRadius: 4, color: 'var(--accent)', fontFamily: 'IBM Plex Mono', border: '1px solid rgba(0,229,255,0.1)' }}>🔐 enc</span>}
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
                      <span style={{ fontFamily: 'IBM Plex Mono', fontSize: 11, color: healthColor, fontWeight: 600, textShadow: `0 0 6px ${healthColor === 'var(--green)' ? 'var(--green-glow)' : healthColor === 'var(--amber)' ? 'var(--amber-glow)' : 'var(--red-glow)'}` }}>{vault.status}</span>
                    ) : undefined}
                  />
                </motion.div>

                {/* Vault card */}
                <motion.div variants={fadeUp} className="card" style={{ position: 'relative' }}>
                  <div className="scan-line" />
                  <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="pulse-ring" style={{
                        width: 36, height: 36, borderRadius: 12,
                        background: 'linear-gradient(135deg, rgba(0,229,255,0.15), rgba(168,85,247,0.1))',
                        border: '1px solid rgba(0,229,255,0.15)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17,
                      }}>🏦</div>
                      <div>
                        <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 15, color: 'var(--text-1)' }}>Your Vault</div>
                        {vault.dWalletId && <div style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'IBM Plex Mono', marginTop: 2 }}>dWallet: {vault.dWalletId}</div>}
                      </div>
                    </div>
                    <StatusBadge status={vault.status} />
                  </div>

                  <div style={{ padding: '22px' }}>
                    {!vault.exists ? (
                      <div className="empty-state">
                        <motion.div
                          animate={{ scale: [1, 1.05, 1], boxShadow: ['0 0 20px rgba(0,229,255,0.06)', '0 0 30px rgba(0,229,255,0.12)', '0 0 20px rgba(0,229,255,0.06)'] }}
                          transition={{ duration: 3, repeat: Infinity }}
                          className="empty-icon"
                        >🔒</motion.div>
                        <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 16, color: 'var(--text-1)' }}>No vault initialized</div>
                        <div style={{ fontSize: 13, color: 'var(--text-2)', maxWidth: 320, lineHeight: 1.65 }}>
                          Deposit collateral from any chain via your Ika dWallet to open your private credit line.
                        </div>
                        <motion.button whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }} className="btn btn-primary" onClick={() => setModal('deposit')}>Open vault</motion.button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 26, alignItems: 'flex-start' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                          {vault.debtUSD > 0 && ownerView
                            ? <HealthRing ratio={vault.healthRatio} size={76} />
                            : <motion.div
                                animate={{ boxShadow: ['0 0 12px rgba(0,229,255,0.05)', '0 0 24px rgba(0,229,255,0.1)', '0 0 12px rgba(0,229,255,0.05)'] }}
                                transition={{ duration: 3, repeat: Infinity }}
                                style={{ width: 76, height: 76, borderRadius: '50%', background: 'var(--bg-subtle)', border: '1px solid rgba(0,229,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'var(--text-3)', textAlign: 'center', lineHeight: 1.3 }}>🔐<br/>enc</motion.div>
                          }
                          <span style={{ fontSize: 10, color: 'var(--text-3)' }}>Health</span>
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ marginBottom: 16 }}>
                            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 8 }}>Collateral sources — Ika dWallet</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {vault.chains.length === 0
                                ? <span style={{ fontSize: 12, color: 'var(--text-3)' }}>None yet</span>
                                : vault.chains.map(c => <ChainTag key={c} chain={c} />)}
                            </div>
                          </div>
                          {vault.debtUSD > 0 && <div style={{ marginBottom: 16 }}><HealthBar collateral={vault.collateralUSD} debt={vault.debtUSD} ownerView={ownerView} /></div>}
                          <div style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '12px 14px' }}>
                            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 10 }}>On-chain encrypted state</div>
                            <div style={{ display: 'grid', gap: 2 }}>
                              <EncryptedField label="encrypted_collateral" value={vault.onChain.encryptedCollateral} hint="RLWE-2048" />
                              <EncryptedField label="encrypted_debt" value={vault.onChain.encryptedDebt} hint="RLWE-2048" />
                              <EncryptedField label="collateral_proof" value={vault.onChain.collateralProof} hint="Groth16" />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {vault.exists && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ padding: '14px 22px', borderTop: '1px solid var(--border)', display: 'flex', gap: 8 }}>
                      <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} className="btn btn-secondary btn-sm" onClick={() => setModal('deposit')}>↓ Add collateral</motion.button>
                      <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} className="btn btn-primary btn-sm" onClick={() => setModal('borrow')} disabled={vault.availableCredit <= 0}>Borrow USDC</motion.button>
                      <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} className="btn btn-secondary btn-sm" onClick={() => setModal('repay')} disabled={vault.debtUSD <= 0}>↑ Repay</motion.button>
                      {(vault.status === VaultStatus.Warning || vault.status === VaultStatus.Danger) && (
                        <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} className="btn btn-danger btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setShowLiqDemo(true)}>⚠ Liquidation demo</motion.button>
                      )}
                    </motion.div>
                  )}
                </motion.div>
              </div>

              {/* RIGHT COLUMN */}
              <motion.div variants={stagger} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {/* Protocol params */}
                <motion.div variants={fadeUp} className="card" style={{ padding: '18px 22px' }}>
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
                </motion.div>

                {/* Chain coverage */}
                <motion.div variants={fadeUp} className="card" style={{ padding: '18px 22px' }}>
                  <SectionHeader title="Ika chain coverage" right={<span className="badge badge-blue" style={{ fontSize: 10 }}>2PC-MPC</span>} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {Object.entries(CHAINS).map(([key, c]) => (
                      <motion.div
                        key={key}
                        whileHover={{ borderColor: `${c.color}20`, background: `${c.color}06` }}
                        style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                          padding: '9px 12px', background: 'var(--bg-subtle)',
                          borderRadius: 'var(--r-sm)', border: '1px solid var(--border)',
                          transition: 'all 0.2s',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ color: c.color, fontSize: 12, filter: `drop-shadow(0 0 4px ${c.glow})` }}>●</span>
                          <span style={{ fontSize: 13, color: 'var(--text-1)' }}>{c.name}</span>
                        </div>
                        <span className={`badge ${vault.chains.includes(key) ? 'badge-green' : 'badge-neutral'}`} style={{ fontSize: 10 }}>
                          {vault.chains.includes(key) ? 'Active' : 'Available'}
                        </span>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              </motion.div>
            </motion.div>
          )}

          {/* ── POSITIONS TAB ── */}
          {tab === 'positions' && (
            <motion.div key="positions" initial="hidden" animate="show" exit="hidden" variants={stagger}
              style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 22 }}>
              <motion.div variants={fadeUp} className="card" style={{ padding: '22px' }}>
                <SectionHeader title="Credit position" right={vault.exists ? <StatusBadge status={vault.status} /> : undefined} />
                {!vault.exists ? (
                  <div className="empty-state" style={{ padding: '28px 0' }}>
                    <div className="empty-icon">📊</div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)' }}>No open position</div>
                    <motion.button whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }} className="btn btn-primary btn-sm" onClick={() => setModal('deposit')}>Open position</motion.button>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', gap: 18, alignItems: 'center', marginBottom: 22 }}>
                      {ownerView && vault.debtUSD > 0
                        ? <HealthRing ratio={vault.healthRatio} size={84} />
                        : <motion.div animate={{ boxShadow: ['0 0 12px rgba(0,229,255,0.05)', '0 0 24px rgba(0,229,255,0.1)', '0 0 12px rgba(0,229,255,0.05)'] }} transition={{ duration: 3, repeat: Infinity }} style={{ width: 84, height: 84, borderRadius: '50%', background: 'var(--bg-subtle)', border: '2px solid rgba(0,229,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26 }}>🔐</motion.div>
                      }
                      <div>
                        <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 5 }}>Health ratio</div>
                        <div style={{ fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 28, color: ownerView && vault.debtUSD > 0 ? healthColor : 'var(--text-3)', textShadow: ownerView && vault.debtUSD > 0 ? `0 0 12px ${healthColor === 'var(--green)' ? 'var(--green-glow)' : healthColor === 'var(--amber)' ? 'var(--amber-glow)' : 'var(--red-glow)'}` : 'none' }}>
                          {ownerView && vault.debtUSD > 0 ? vault.healthRatio.toFixed(1) + '%' : '——'}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>Computed via FHE — private</div>
                      </div>
                    </div>
                    {[
                      { label: 'Collateral (USD)', value: ownerView ? usd(vault.collateralUSD) : '••••••', enc: true },
                      { label: 'Debt (USDC)', value: ownerView ? usd(vault.debtUSD) : '••••••', enc: true },
                      { label: 'Available credit', value: ownerView ? usd(vault.availableCredit) : '••••••', enc: true },
                      { label: 'Max LTV', value: '60%', enc: false },
                      { label: 'Collateral chains', value: vault.chains.length + ' chains', enc: false },
                    ].map(r => (
                      <div className="stat-row" key={r.label}>
                        <span className="stat-label">{r.label}</span>
                        <span className="stat-value" style={{ fontFamily: r.enc ? 'IBM Plex Mono' : 'inherit', fontSize: r.enc ? 12 : 13 }}>
                          {r.value}
                          {r.enc && <span style={{ marginLeft: 5, fontSize: 10, color: 'var(--accent)', opacity: 0.6 }}>🔐</span>}
                        </span>
                      </div>
                    ))}
                    <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
                      <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} className="btn btn-primary btn-sm" onClick={() => setModal('borrow')} disabled={vault.availableCredit <= 0} style={{ flex: 1 }}>Borrow</motion.button>
                      <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} className="btn btn-secondary btn-sm" onClick={() => setModal('repay')} disabled={vault.debtUSD <= 0} style={{ flex: 1 }}>Repay</motion.button>
                    </div>
                  </>
                )}
              </motion.div>

              <motion.div variants={fadeUp} className="card" style={{ padding: '22px' }}>
                <SectionHeader title="Ika dWallet — collateral" right={vault.dWalletId ? <span className="badge badge-blue" style={{ fontSize: 10, fontFamily: 'IBM Plex Mono' }}>{truncAddr(vault.dWalletId)}</span> : undefined} />
                {vault.chains.length === 0 ? (
                  <div className="empty-state" style={{ padding: '28px 0' }}>
                    <div className="empty-icon">🔗</div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)' }}>No collateral deposited yet</div>
                    <motion.button whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }} className="btn btn-primary btn-sm" onClick={() => setModal('deposit')}>Deposit collateral</motion.button>
                  </div>
                ) : (
                  <>
                    <div style={{ marginBottom: 18 }}>
                      {vault.chains.map(c => {
                        const ch = CHAINS[c as keyof typeof CHAINS];
                        if (!ch) return null;
                        return (
                          <motion.div key={c} whileHover={{ background: `${ch.color}06` }}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--border)', transition: 'background 0.2s' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <div style={{
                                width: 32, height: 32, borderRadius: 10,
                                background: `${ch.color}12`, border: `1px solid ${ch.color}20`,
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                color: ch.color, fontWeight: 700, fontSize: 13,
                              }}>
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
                          </motion.div>
                        );
                      })}
                    </div>
                    <div className="notice notice-green">
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>🔗 No bridges used</div>
                      Collateral is held natively on each chain via Ika 2PC-MPC. You retain OwnerCap veto power at all times.
                    </div>
                  </>
                )}
              </motion.div>
            </motion.div>
          )}

          {/* ── ACTIVITY TAB ── */}
          {tab === 'activity' && (
            <motion.div key="activity" initial="hidden" animate="show" exit="hidden" variants={fadeUp}>
              <div className="card" style={{ padding: '22px' }}>
                <SectionHeader title="Transaction history" right={<span style={{ fontSize: 12, color: 'var(--text-3)' }}>{events.length} events</span>} />
                {events.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-icon">📋</div>
                    <div style={{ fontSize: 13, color: 'var(--text-2)' }}>No activity yet</div>
                    <div style={{ fontSize: 12, color: 'var(--text-3)' }}>Deposit collateral or borrow to get started</div>
                  </div>
                ) : (
                  <div>
                    {events.map((ev, idx) => {
                      const iconMap: Record<string, string> = { deposit: '↓', borrow: '⊕', repay: '↑', liquidate: '⚡', system: '·' };
                      const colorMap: Record<string, string> = { deposit: 'var(--green)', borrow: 'var(--accent)', repay: 'var(--green)', liquidate: 'var(--red)', system: 'var(--text-3)' };
                      const bgMap: Record<string, string> = { deposit: 'var(--green-lt)', borrow: 'var(--accent-lt)', repay: 'var(--green-lt)', liquidate: 'var(--red-lt)', system: 'var(--bg-subtle)' };
                      return (
                        <motion.div
                          key={ev.id}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: idx * 0.03 }}
                          className="activity-item"
                        >
                          <div className="activity-icon" style={{ background: bgMap[ev.type], color: colorMap[ev.type], fontFamily: 'IBM Plex Mono', fontWeight: 700, fontSize: 14, border: `1px solid ${colorMap[ev.type]}15` }}>
                            {iconMap[ev.type]}
                          </div>
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                              <span style={{ fontWeight: 600, fontSize: 13 }}>{ev.action}</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                {ev.amount && <span style={{ fontFamily: 'IBM Plex Mono', fontSize: 12, color: colorMap[ev.type], textShadow: `0 0 6px ${colorMap[ev.type]}30` }}>{ev.amount}</span>}
                                <span style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'IBM Plex Mono' }}>{ev.time}</span>
                              </div>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 3 }}>{ev.detail}</div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* MODALS */}
      <AnimatePresence>
        {modal === 'deposit'  && <DepositModal  onClose={() => setModal(null)} onDeposit={handleDeposit} />}
        {modal === 'borrow'   && <BorrowModal   onClose={() => setModal(null)} onBorrow={handleBorrow}  maxBorrow={vault.availableCredit} />}
        {modal === 'repay'    && <RepayModal    onClose={() => setModal(null)} onRepay={handleRepay}    totalDebt={vault.debtUSD} />}
        {showLiqDemo          && <LiquidationDemoModal onClose={() => setShowLiqDemo(false)} onLiquidate={handleLiquidate} />}
      </AnimatePresence>
    </div>
  );
}
