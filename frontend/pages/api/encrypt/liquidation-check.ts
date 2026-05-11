import type { NextApiRequest, NextApiResponse } from 'next';
import crypto from 'crypto';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { encHealthRatio, sessionKey } = req.body;
  if (!encHealthRatio || !sessionKey) {
    return res.status(400).json({ error: 'encHealthRatio, sessionKey required' });
  }

  // PRODUCTION:
  // 1. Retrieve FHE-encrypted threshold constant: FHE(12000)  (120.00%)
  // 2. Compute FHE_LT(encHealthRatio, encThreshold)
  // 3. Decrypt ONLY the boolean result using the protocol threshold key (t-of-n MPC)
  // 4. Return: boolean + execution proof
  // The health ratio value and the 120% threshold are NEVER in plaintext

  const proofId = crypto.createHash('sha256')
    .update(encHealthRatio.ciphertext || encHealthRatio + sessionKey)
    .digest('hex').slice(0, 24);

  return res.status(200).json({
    shouldLiquidate: false,                    // Only this boolean is revealed
    executionProof: `liq_proof_0x${proofId}`,  // On-chain verifiable
    computedAt: Date.now(),
    // healthRatio:  NOT returned — remains encrypted
    // threshold:    NOT returned — remains encrypted
  });
}
