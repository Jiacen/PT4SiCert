import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getDefaultHomePath } from "@/lib/permissions";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (user) {
    redirect(getDefaultHomePath(user));
  }
  redirect("/login");
}
