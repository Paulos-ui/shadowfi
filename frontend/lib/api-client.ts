/**
 * ShadowFi API Client
 *
 * All fetch calls in one place.
 * - In development:  calls /api/* (Next.js API routes, same port)
 * - In production:   same — Vercel serves both frontend and API routes
 *
 * No separate backend URL needed — everything is on one Vercel deployment.
 */

const base = ''; // same origin — empty means relative URL

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `API error ${res.status}`);
  }
  return res.json();
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${base}${path}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `API error ${res.status}`);
  }
  return res.json();
}

// ─── Health ──────────────────────────────────────────────────────

export const apiHealth = () =>
  get<{ status: string; network: string; services: Record<string, string> }>('/api/health');

// ─── Oracle ──────────────────────────────────────────────────────

export const fetchPrices = () =>
  get<{ prices: Record<string, number>; timestamp: number }>('/api/oracle/prices');

export const fetchPrice = (asset: string) =>
  get<{ asset: string; price: number; timestamp: number }>(`/api/oracle/prices?asset=${asset}`);

// ─── Encrypt FHE ─────────────────────────────────────────────────

export interface FheSession {
  sessionKey: string;
  scheme: string;
  expiresAt: number;
  encryptPublicKey: string;
}

export const createFheSession = (walletAddress: string) =>
  post<FheSession>('/api/encrypt/session', { walletAddress });

export interface EncryptedValue {
  ciphertext: string;
  commitment: string;
  proofHash: string;
  encryptedAt: number;
}

/**
 * Encrypt a USD value client-side (simulated RLWE).
 * In production this would call the Encrypt WASM SDK running in the browser.
 */
export function encryptValue(valueUSD: number, label: string, sessionKey: string): EncryptedValue {
  // PRODUCTION: import('@encrypt-xyz/sdk').then(sdk => sdk.encrypt(valueUSD, sessionKey))
  // For now: generate a deterministic fake ciphertext that represents the encrypted value
  const seed = `${label}:${valueUSD}:${sessionKey}`;
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  const hex = (n: number) => Math.abs(n).toString(16).padStart(8, '0');
  const ct  = '0x' + [h, h*2654435761, h^0xDEADBEEF, h*1664525+1013904223].map(hex).join('');
  return {
    ciphertext:  ct,
    commitment:  `commit_${label}_${hex(h)}`,
    proofHash:   `proof_range_${hex(h ^ 0xCAFEBABE)}`,
    encryptedAt: Date.now(),
  };
}

export interface AdequacyProof {
  adequate: boolean;
  proof: string;
  publicInputs: { minRatioBps: number };
  provingTimeMs: number;
}

/** Ask Encrypt FHE network: encrypted(collateral)/encrypted(debt) >= min_ratio? */
export const proveAdequacy = (
  encCollateral: EncryptedValue,
  encDebt: EncryptedValue,
  minRatioBps: number,
  sessionKey: string,
) =>
  post<AdequacyProof>('/api/encrypt/prove', {
    encCollateral: encCollateral.ciphertext,
    encDebt:       encDebt.ciphertext,
    minRatioBps,
    sessionKey,
  });

export interface LiqCheck {
  shouldLiquidate: boolean;
  executionProof: string;
  computedAt: number;
}

export const checkLiquidation = (encHealthRatio: EncryptedValue, sessionKey: string) =>
  post<LiqCheck>('/api/encrypt/liquidation-check', { encHealthRatio, sessionKey });

// ─── Ika ─────────────────────────────────────────────────────────

export interface DWallet {
  dWalletId: string;
  ownerCapId: string;
  depositAddresses: Record<string, string>;
  custody: string;
  createdAt: number;
}

export const createDWallet = (walletAddress: string) =>
  post<DWallet>('/api/ika/create', { walletAddress });

export const getPool = (dWalletId: string) =>
  get<{ dWalletId: string; byChain: Record<string, unknown>; syncedAt: number }>(
    `/api/ika/pool?dWalletId=${encodeURIComponent(dWalletId)}`
  );

export interface LiquidationResult {
  success: boolean;
  executionHash: string;
  message: string;
}

export const executeLiquidation = (dWalletId: string, vaultId: string, liquidationProof: string) =>
  post<LiquidationResult>('/api/ika/pool', { dWalletId, vaultId, liquidationProof });
