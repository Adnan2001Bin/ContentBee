/* Small pieces the admin contract files share (contract/admin.ts, contract/admin-business.ts). */
import { z } from "zod";

/** An instant as an ISO string. */
export const Iso = z.string();
export const AdminReasonSchema = z.string().trim().min(3, "Say why (at least 3 characters).").max(500);
export const AdminReasonInputSchema = z.object({ reason: AdminReasonSchema }).strict();
export const PageQuery = z.object({ q: z.string().trim().max(200).optional(), page: z.coerce.number().int().min(1).max(100_000).default(1) }).strict();
export const paged = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), page: z.number(), pageSize: z.number(), total: z.number() });
