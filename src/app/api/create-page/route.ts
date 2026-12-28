import { answerCreatePage } from "@/lib/create-page-request.server";
import { readCreatePage } from "@/lib/create-page.server";

/** What the Create page needs to know about this account. `?from=` is a project to go back to. */
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  return answerCreatePage("api/create-page", (user) => readCreatePage(user, query.get("from"), query.get("style")));
}
