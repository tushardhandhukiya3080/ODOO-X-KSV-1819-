import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah } from "../../lib/http.js";
import { requireAuth, userId } from "../../middleware/auth.js";

export const walletRouter = Router();
walletRouter.use(requireAuth);

async function ensureWallet(uid: string) {
  return prisma.wallet.upsert({
    where: { userId: uid },
    update: {},
    create: { userId: uid, balance: 0 },
  });
}

walletRouter.get(
  "/",
  ah(async (req, res) => {
    const wallet = await ensureWallet(userId(req));
    const transactions = await prisma.walletTransaction.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json({ balance: wallet.balance, transactions });
  })
);

walletRouter.post(
  "/recharge",
  ah(async (req, res) => {
    const b = z.object({ amount: z.number().positive().max(100000) }).parse(req.body);
    const wallet = await ensureWallet(userId(req));
    const updated = await prisma.$transaction(async (tx) => {
      await tx.walletTransaction.create({
        data: { walletId: wallet.id, type: "CREDIT", amount: b.amount, ref: "Wallet recharge" },
      });
      return tx.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: b.amount } } });
    });
    res.json({ balance: updated.balance });
  })
);
