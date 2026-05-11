/**
 * ShadowFi — Solana program client
 * Uses @coral-xyz/anchor (v0.30) — replaces deprecated @project-serum/anchor
 *
 * For devnet testing: the program ID below is a placeholder.
 * After `anchor deploy --provider.cluster devnet`, update NEXT_PUBLIC_PROGRAM_ID.
 * Until then, vault state is simulated client-side for demo purposes.
 */

import {
  Connection,
  PublicKey,
  LAMPORTS_PER_SOL,
  clusterApiUrl,
} from "@solana/web3.js";

export const PROGRAM_ID_STRING =
  process.env.NEXT_PUBLIC_PROGRAM_ID ||
  "SHADoFi11111111111111111111111111111111111111";

export function getProgramId(): PublicKey | null {
  try {
    return new PublicKey(PROGRAM_ID_STRING);
  } catch {
    return null;
  }
}

export const SOLANA_RPC =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL || clusterApiUrl("devnet");

export const NETWORK =
  (process.env.NEXT_PUBLIC_SOLANA_NETWORK as "devnet" | "mainnet-beta") ||
  "devnet";

export enum VaultStatus {
  Empty = "empty",
  Active = "active",
  Warning = "warning",
  Danger = "danger",
  Liquidated = "liquidated",
}

export interface VaultState {
  exists: boolean;
  status: VaultStatus;
  collateralUSD: number;
  debtUSD: number;
  healthRatio: number;
  availableCredit: number;
  chains: string[];
  dWalletId: string | null;
  onChain: {
    encryptedCollateral: string;
    encryptedDebt: string;
    encryptedHealth: string;
    collateralProof: string;
  };
}

export const EMPTY_VAULT: VaultState = {
  exists: false,
  status: VaultStatus.Empty,
  collateralUSD: 0,
  debtUSD: 0,
  healthRatio: 0,
  availableCredit: 0,
  chains: [],
  dWalletId: null,
  onChain: {
    encryptedCollateral: "0x" + "0".repeat(64),
    encryptedDebt: "0x" + "0".repeat(64),
    encryptedHealth: "0x" + "0".repeat(64),
    collateralProof: "0x" + "0".repeat(48),
  },
};

let _connection: Connection | null = null;
export function getConnection(): Connection {
  if (!_connection) {
    _connection = new Connection(SOLANA_RPC, { commitment: "confirmed" });
  }
  return _connection;
}

export async function getSolBalance(owner: PublicKey): Promise<number> {
  try {
    const lamports = await getConnection().getBalance(owner);
    return lamports / LAMPORTS_PER_SOL;
  } catch {
    return 0;
  }
}

export async function requestAirdrop(owner: PublicKey): Promise<string> {
  const conn = getConnection();
  const sig = await conn.requestAirdrop(owner, 2 * LAMPORTS_PER_SOL);
  await conn.confirmTransaction(sig, "confirmed");
  return sig;
}

export function computeVaultStatus(c: number, d: number): VaultStatus {
  if (c === 0) return VaultStatus.Empty;
  if (d === 0) return VaultStatus.Active;
  const r = (c / d) * 100;
  if (r < 120) return VaultStatus.Danger;
  if (r < 150) return VaultStatus.Warning;
  return VaultStatus.Active;
}

export function computeHealth(c: number, d: number): number {
  return d === 0 ? 999 : (c / d) * 100;
}

export function computeAvailableCredit(c: number, d: number): number {
  return Math.max(0, c * 0.6 - d);
}

export function mockCiphertext(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  return "0x" + Array.from({ length: 8 }, (_, i) =>
    ((h * (i + 1) * 2654435761) >>> 0).toString(16).padStart(8, "0")
  ).join("");
}

export const ASSET_PRICES: Record<string, number> = {
  SOL: 180, ETH: 3800, WBTC: 65000, AVAX: 38, MATIC: 0.9, BNB: 580, USDC: 1,
};

export function getAssetPrice(symbol: string): number {
  return ASSET_PRICES[symbol.toUpperCase()] ?? 1;
}
