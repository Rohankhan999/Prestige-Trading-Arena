import {db} from "@/lib/db";
import {decryptMt5Secret} from "@/lib/crypto";

export async function bridgeAccounts(){
    const rows = await db.tradingAccount.findMany({
      where: {
        accountType: "DEMO",
        investorSecretEncrypted: { not: null },
        user: { active: true },
      },
      select: {
        id: true,
        accountLogin: true,
        server: true,
        investorSecretEncrypted: true,
      },
    });

    return rows.map((account) => ({
      accountId: account.id,
      login: account.accountLogin,
      server: (account.server || "").trim(),
      password: decryptMt5Secret(account.investorSecretEncrypted!),
    }));

}
