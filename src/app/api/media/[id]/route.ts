import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { resolveSafeMediaPath } from "@/lib/media";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const mediaId = Number(id);
  if (!Number.isInteger(mediaId) || mediaId <= 0) {
    return NextResponse.json({ error: "无效媒体 ID" }, { status: 400 });
  }

  const res = await query<{ storage_path: string; mime_type: string }>(
    `SELECT storage_path, mime_type FROM media_assets WHERE id = $1 LIMIT 1`,
    [mediaId]
  );
  if (res.rows.length === 0) {
    return NextResponse.json({ error: "图片不存在" }, { status: 404 });
  }

  try {
    const absPath = resolveSafeMediaPath(res.rows[0].storage_path);
    if (!fs.existsSync(absPath)) {
      return NextResponse.json({ error: "图片文件已丢失" }, { status: 404 });
    }
    const buf = fs.readFileSync(absPath);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": res.rows[0].mime_type,
        "Content-Length": String(buf.length),
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("Read media error:", err);
    return NextResponse.json({ error: "读取媒体失败" }, { status: 500 });
  }
}
