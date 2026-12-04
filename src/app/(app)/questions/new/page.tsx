import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import QuestionEditor from "@/components/QuestionEditor";

export default async function NewQuestionPage({
  searchParams,
}: {
  searchParams: Promise<{ subject_id?: string }>;
}) {
  const sp = await searchParams;
  const defaultSubjectId = sp.subject_id ? Number(sp.subject_id) : undefined;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <Link
            href="/questions"
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#007a7c] mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回题库列表
          </Link>
          <h1 className="text-xl font-semibold text-slate-900">在线出题</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            支持题干、各独立选项及解析直接 Ctrl+V 贴图；选择题强制校验有效选项 ≥ 4 项
          </p>
        </div>
      </div>

      <QuestionEditor defaultSubjectId={defaultSubjectId} />
    </div>
  );
}
