import {NextRequest,NextResponse} from "next/server";
import {finalizeExpiredCompetitions} from "@/lib/competition";
import {sweepStaleAccounts} from "@/lib/monitor";

export const dynamic="force-dynamic";

export async function GET(req:NextRequest){
  const secret=process.env.CRON_SECRET;
  if(!secret||req.headers.get("authorization")!==`Bearer ${secret}`){
    return NextResponse.json({error:"Unauthorized"},{status:401});
  }
  const competitions=await finalizeExpiredCompetitions();
  const alerts=await sweepStaleAccounts(new Date(),true);
  return NextResponse.json({competitions,alerts});
}
