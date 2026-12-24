import { answerCreatePage } from "@/lib/create-page-request.server";
import { prepareCreateProject } from "@/lib/create-page.server";

/** Makes the project of one press on "สร้างคลิป", or says which job that press already started. */
export async function POST(req: Request) {
  return answerCreatePage("api/create-page/prepare", async (user) => (
    prepareCreateProject(user, await req.json().catch(() => null))
  ));
}
