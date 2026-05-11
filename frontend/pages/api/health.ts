import type { NextApiRequest, NextApiResponse } from 'next';

export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.json({
    status: 'ok',
    version: '1.0.0',
    network: process.env.NEXT_PUBLIC_SOLANA_NETWORK || 'devnet',
    services: { encrypt: 'mock', ika: 'mock', solana: 'connected' },
    timestamp: Date.now(),
  });
}
