import type { NextApiRequest, NextApiResponse } from 'next';
import crypto from 'crypto';

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { walletAddress } = req.body;
  if (!walletAddress || typeof walletAddress !== 'string') {
    return res.status(400).json({ error: 'walletAddress required' });
  }

  // In production: call Encrypt FHE node to establish RLWE session
  // POST https://encrypt-node.shadowfi.xyz/v1/session
  // For now: generate a deterministic-looking session key
  const seed = `${walletAddress}:${Date.now()}`;
  const sessionKey = 'fhe_sess_' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 16);

  return res.status(200).json({
    sessionKey,
    scheme: 'REFHE/RLWE-2048',
    expiresAt: Date.now() + 3_600_000, // 1 hour
    encryptPublicKey: process.env.ENCRYPT_PUBLIC_KEY || 'enc_pk_devnet_placeholder',
  });
}
