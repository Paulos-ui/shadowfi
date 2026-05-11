import type { NextApiRequest, NextApiResponse } from 'next';
import crypto from 'crypto';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { method } = req;

  // GET /api/ika/pool?dWalletId=...
  if (method === 'GET') {
    const { dWalletId } = req.query;
    if (!dWalletId) return res.status(400).json({ error: 'dWalletId required' });

    // PRODUCTION: GET https://ika-api.xyz/v1/pool/:dWalletId
    // Returns aggregated cross-chain balances signed by Ika threshold key
    return res.status(200).json({
      dWalletId,
      totalUSDValue: 0,    // encrypted in production
      byChain: {
        ethereum:  { assets: [], totalUSD: 0 },
        polygon:   { assets: [], totalUSD: 0 },
        avalanche: { assets: [], totalUSD: 0 },
        bsc:       { assets: [], totalUSD: 0 },
        solana:    { assets: [], totalUSD: 0 },
      },
      syncedAt: Date.now(),
    });
  }

  // POST /api/ika/pool  -> liquidation execution
  if (method === 'POST') {
    const { dWalletId, vaultId, liquidationProof } = req.body;
    if (!dWalletId || !vaultId || !liquidationProof) {
      return res.status(400).json({ error: 'dWalletId, vaultId, liquidationProof required' });
    }

    // PRODUCTION: POST https://ika-api.xyz/v1/liquidate
    // Ika verifies the proof, coordinates 2PC signing across all chains
    // Returns a cross-chain execution hash
    const executionHash = `ika_exec_${crypto.randomBytes(16).toString('hex')}`;
    return res.status(200).json({
      success: true,
      executionHash,
      message: 'Cross-chain liquidation executed. No position details exposed to liquidator.',
    });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
