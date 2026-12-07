"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Edit3 } from "lucide-react";

interface RevisionItem {
  id: number;
  short_code: string;
  subject_name: string;
  topic_name: string;
  question_type: string;
  difficulty: string;
  stem: string;
  revision_comment: string;
  adjudicator_name: string | null;
  last_adjudicated_at: string | null;
  review_comments: Array<{ reviewer_name: string; vote: string; comment: string }>;
}

export default function MyRevisionsPage() {
  const [items, setItems] = useState<RevisionItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/questions/my-revisions")
      .then((r) => r.json())
      .then((d) => setItems(d.items || []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">待我修改工作台</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          这里展示被审阅人或管理员退回的题目及修改意见，修改保存后将自动重新提交至「待审核」队列
        </p>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-slate-400">
          加载中...
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
          <div className="text-base font-medium text-slate-800">暂无待我修改的退回题目</div>
          <p className="text-xs text-slate-500">您提交的题目目前没有待修订项。</p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div key={item.id} className="bg-white border border-rose-200 rounded-lg p-4 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-sm text-[#007a7c]">
                      {item.short_code}
                    </span>
                    <span className="text-xs text-slate-500">
                      {item.subject_name} · {item.topic_name}
                    </span>
                  </div>
                  <div className="text-sm text-slate-900 mt-1">{item.stem}</div>
                </div>
                <Link
                  href={`/questions/${item.id}?from=%2Fmy-revisions`}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#007a7c] hover:bg-[#005c5e] text-white text-xs font-medium"
                >
                  <Edit3 className="w-3.5 h-3.5" /> 立即修改并重提
                </Link>
              </div>

              <div className="rounded border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                  退回修改意见
                  {item.adjudicator_name && (
                    <span className="font-normal text-rose-700">（{item.adjudicator_name}）</span>
                  )}
                </div>
                <div>{item.revision_comment || "请核查题干、选项与答案准确性后重新提交。"}</div>
                {item.review_comments.length > 0 && (
                  <div className="pt-1 border-t border-rose-200/70 space-y-0.5 text-[11px] text-rose-800">
                    {item.review_comments.map((rc, i) => (
                      <div key={i}>
                        • {rc.reviewer_name}：{rc.comment}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
