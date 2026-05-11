import type { NextApiRequest, NextApiResponse } from 'next';

// Static prices — replace with Pyth Network feed in production:
// https://hermes.pyth.network/api/latest_price_feeds?ids[]=...
const PRICES: Record<string, number> = {
  SOL: 180, ETH: 3800, WBTC: 65000,
  AVAX: 38, MATIC: 0.9, BNB: 580, USDC: 1,
};

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  // GET /api/oracle/prices  → all prices
  // GET /api/oracle/prices?asset=ETH  → single asset
  const { asset } = req.query;

  if (asset && typeof asset === 'string') {
    const sym = asset.toUpperCase();
    const price = PRICES[sym];
    if (!price) return res.status(404).json({ error: `Unknown asset: ${sym}` });
    return res.status(200).json({ asset: sym, price, timestamp: Date.now(), source: 'mock (use Pyth in prod)' });
  }

  return res.status(200).json({
    prices: PRICES,
    timestamp: Date.now(),
    source: 'mock (use Pyth in prod)',
  });
}
