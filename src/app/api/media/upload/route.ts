import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { hasAnyPermission } from "@/lib/permissions";
import { saveMediaBuffer } from "@/lib/media";

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["question:create_own", "question:edit_any", "question:import"])) {
    return NextResponse.json({ error: "当前角色无权上传题库图片" }, { status: 403 });
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    let buffer: Buffer;
    let mimeType: string | undefined;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: "请上传图片文件" }, { status: 400 });
      }
      buffer = Buffer.from(await file.arrayBuffer());
      mimeType = file.type || undefined;
    } else {
      const body = (await req.json()) as { data_url?: string };
      const dataUrl = body?.data_url || "";
      const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        return NextResponse.json({ error: "无效的图片数据" }, { status: 400 });
      }
      mimeType = match[1];
      buffer = Buffer.from(match[2], "base64");
    }

    const saved = await saveMediaBuffer(buffer, {
      mimeType,
      uploadedBy: auth.user.id,
    });

    return NextResponse.json(
      {
        id: saved.id,
        url: `/api/media/${saved.id}`,
        mime_type: saved.mime_type,
        file_size: saved.file_size,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "上传图片失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
