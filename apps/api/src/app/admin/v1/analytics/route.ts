import { analyticsDashboard } from '@/lib/analytics';
import { handle, json } from '@/lib/http';
import { requireStaff } from '@/lib/staff';

/** Product analytics: aggregates only, small groups hidden. */
export const GET = handle(async (req: Request) => {
  await requireStaff(req, 'analytics.view');
  return json(await analyticsDashboard());
});
