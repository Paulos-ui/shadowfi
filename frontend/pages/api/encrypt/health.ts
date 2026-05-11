import type { NextApiRequest, NextApiResponse } from 'next';
import crypto from 'crypto';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { encCollateral, encDebt, sessionKey } = req.body;
  if (!encCollateral || !encDebt || !sessionKey) {
    return res.status(400).json({ error: 'encCollateral, encDebt, sessionKey required' });
  }

  // PRODUCTION: forward ciphertexts to Encrypt FHE node
  // POST https://encrypt-node.shadowfi.xyz/v1/compute
  // Body: { op: 'DIV', a: encCollateral, b: encDebt, session: sessionKey }
  // The node computes FHE(collateral) / FHE(debt) homomorphically
  // Returns: FHE(health_ratio) — still encrypted

  const resultId = crypto.createHash('sha256')
    .update(encCollateral + encDebt + sessionKey)
    .digest('hex').slice(0, 16);

  return res.status(200).json({
    encHealthRatio: {
      ciphertext: `rlwe_${resultId}`,
      commitment: `commit_health_${resultId}`,
      proofHash: `proof_div_${resultId}`,
      encryptedAt: Date.now(),
    },
    operation: 'FHE_DIV',
    computedAt: Date.now(),
  });
}
