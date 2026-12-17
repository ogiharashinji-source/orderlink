"use client";
import { Fragment, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";

const isPdfUrl = (url: string) => /\.pdf($|\?)/i.test(url);

type RequestItem = {
  id: number;
  requestedQty: number;
  confirmedQty: number | null;
  unitPrice: number;
  wholesalePrice: number | null;
  volume: string | null;
  productName: string | null;
  productCategory: string | null;
  productSakaMai: string | null;
  productSeimaiWari: string | null;
  productAlcohol: string | null;
  order: { status: string } | null;
  product: { name: string; unit1800: string | null; unit720: string | null; unitOther: string | null; jan1800: string | null; jan720: string | null; janOther: string | null; stock1800: number | null; stock720: number | null; category: string | null; sakaMai: string | null; seimaiWari: string | null; alcohol: string | null; kind: string | null; wholesalePrice1800: number | null; wholesalePrice720: number | null; wholesalePriceOther: number | null; description: string | null; imageUrl: string | null } | null;
};

type OrderRequest = {
  id: number;
  requestNumber: string;
  status: "PENDING" | "CONFIRMED" | "REJECTED";
  cancelled?: boolean;
  requestedAt: string;
  confirmedAt: string | null;
  notes: string | null;
  adminReply: string | null;
  customer: { name: string; address: string | null; phone: string | null; faxNumber: string | null; email: string | null };
  sellerName: string | null;
  sellerAddress: string | null;
  sellerPhone: string | null;
  sellerFax: string | null;
  sellerEmail: string | null;
  company: { setting: { companyName: string; address: string | null; phone: string | null; faxNumber: string | null; email: string | null } | null } | null;
  items: RequestItem[];
};

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  PENDING:   { label: "確認待ち", cls: "bg-yellow-100 text-yellow-700" },
  CONFIRMED: { label: "受注確定", cls: "bg-green-100 text-green-700" },
  REJECTED:  { label: "在庫なし", cls: "bg-red-100 text-red-600" },
};

export default function PortalOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const itemId = Number(searchParams.get("item") ?? "0");
  const [order, setOrder] = useState<OrderRequest | null>(null);
  const [editing, setEditing] = useState(searchParams.get("edit") === "1");
  const [editQtys, setEditQtys] = useState<Record<number, number>>({});
  const [editNotes, setEditNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [descModal, setDescModal] = useState<{ name: string; description: string; imageUrl: string | null } | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const router = useRouter();

  const loadOrder = () => {
    fetch("/api/customer/orders").then((r) => r.json()).then((orders: OrderRequest[]) => {
      const found = orders.find((o) => o.id === Number(id));
      if (found) {
        setOrder(found);
        const qtys: Record<number, number> = {};
        found.items.forEach((item) => { qtys[item.id] = item.requestedQty; });
        setEditQtys(qtys);
        setEditNotes(found.notes ?? "");
      } else {
        router.push("/portal/orders");
      }
    });
  };

  useEffect(() => {
    loadOrder();
  }, [id]);

  if (!order) return <div className="text-center py-20 text-gray-400">読み込み中...</div>;

  // ?item= が未指定の場合は最初の商品へリダイレクト
  if (!itemId && order.items.length > 0) {
    router.replace(`/portal/orders/${id}?item=${order.items[0].id}`);
    return <div className="text-center py-20 text-gray-400">読み込み中...</div>;
  }

  const displayItems = itemId
    ? order.items.filter((i) => i.id === itemId)
    : order.items;

  const getLot = (item: RequestItem) =>
    parseInt(
      item.volume === "1800ml" ? (item.product?.unit1800 ?? "1")
      : item.volume === "720ml" ? (item.product?.unit720 ?? "1")
      : (item.product?.unitOther ?? "1")
    ) || 1;

  // 受注確定時にスナップショットされた卸売値を優先する（商品マスタの後の値上げ・値下げの影響を受けない）。
  // スナップショットがない過去データ（この機能追加より前の受注）だけ、現在の商品マスタの値にフォールバックする。
  const getWholesalePrice = (item: RequestItem): number | null => {
    if (item.wholesalePrice != null) return item.wholesalePrice;
    if (item.volume === "1800ml") return item.product?.wholesalePrice1800 ?? null;
    if (item.volume === "720ml") return item.product?.wholesalePrice720 ?? null;
    return item.product?.wholesalePriceOther ?? null;
  };

  const currentQtys = editing
    ? editQtys
    : order.status === "REJECTED"
    ? Object.fromEntries(order.items.map((i) => [i.id, 0]))
    : Object.fromEntries(order.items.map((i) => [i.id, i.confirmedQty ?? i.requestedQty]));

  // 表示中の商品だけで合計を計算
  const total = displayItems.reduce((sum, item) => {
    if (order.cancelled || item.order?.status === "CANCELLED") return sum;
    const wp = getWholesalePrice(item);
    if (wp == null) return sum;
    return sum + (currentQtys[item.id] ?? item.requestedQty) * getLot(item) * wp;
  }, 0);

  const st = STATUS_LABEL[order.status] ?? { label: order.status, cls: "bg-gray-100 text-gray-500" };

  const handleDelete = async () => {
    if (!order) return;
    if (!confirm("この注文を削除しますか？")) return;
    setDeleting(true);
    const res = await fetch(`/api/customer/orders/${order.id}`, { method: "DELETE" });
    setDeleting(false);
    if (res.ok) {
      router.push("/portal/orders");
    } else {
      const data = await res.json();
      alert(data.error ?? "削除に失敗しました");
    }
  };

  const handleSave = async () => {
    if (!order) return;
    setSaving(true);
    const res = await fetch(`/api/customer/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: displayItems.map((item) => ({ id: item.id, requestedQty: editQtys[item.id] ?? item.requestedQty })),
        notes: editNotes,
      }),
    });
    setSaving(false);
    if (res.ok) {
      alert("保存しました");
      router.push("/portal/orders");
    } else {
      const data = await res.json();
      alert(data.error ?? "保存に失敗しました");
    }
  };

  return (
    <>
    <div className="space-y-4">

      {/* パンくず */}
      <div className="flex items-center gap-2 text-sm text-gray-500">
        <Link href="/portal/orders" className="hover:text-blue-600">発注管理</Link>
        <span>›</span>
        <span>{order.requestNumber}</span>
        {itemId > 0 && displayItems[0] && (
          <>
            <span>›</span>
            <span>{displayItems[0].productName ?? displayItems[0].product?.name ?? "—"}</span>
          </>
        )}
      </div>

      {/* ヘッダー */}
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-900">注文日：{new Date(order.confirmedAt ?? order.requestedAt).toLocaleDateString("ja-JP")}</p>
        <div className="flex items-center gap-2">
          {order.status === "PENDING" && !editing && (
            <button onClick={() => setEditing(true)}
              className="text-sm bg-blue-600 text-white px-4 py-1.5 rounded-lg hover:bg-blue-700">
              編集
            </button>
          )}
          {editing && (
            <>
              <button onClick={handleDelete} disabled={deleting}
                className="text-sm text-red-500 border border-red-300 px-4 py-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50">
                {deleting ? "削除中..." : "削除"}
              </button>
              <button onClick={handleSave} disabled={saving}
                className="text-sm bg-blue-600 text-white px-4 py-1.5 rounded-lg hover:bg-blue-700 disabled:opacity-50">
                {saving ? "保存中..." : "保存"}
              </button>
            </>
          )}
          {order.status === "CONFIRMED" && !order.cancelled && (
            <span className="text-sm text-red-600 font-medium">＊発注確定後のキャンセルは、発注先に依頼して削除してください。</span>
          )}
          <button onClick={() => router.push("/portal/orders")} className="text-sm text-blue-600 hover:underline">戻る</button>
        </div>
      </div>

      {/* 発注先情報 */}
      <div className="bg-white rounded-lg shadow p-5">
        <h2 className="font-semibold text-gray-800 mb-3">発注先</h2>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <span className="text-gray-500">会社名</span>
            <p className="font-medium">{order.sellerName ?? order.company?.setting?.companyName ?? "—"}</p>
          </div>
          <div><span className="text-gray-500">住所</span><p className="font-medium">{order.sellerAddress ?? order.company?.setting?.address ?? "—"}</p></div>
          <div><span className="text-gray-500">電話</span><p className="font-medium">{order.sellerPhone ?? order.company?.setting?.phone ?? "—"}</p></div>
          <div><span className="text-gray-500">FAX</span><p className="font-medium">{order.sellerFax ?? order.company?.setting?.faxNumber ?? "—"}</p></div>
        </div>
      </div>

      {/* 発注明細 */}
      <div className="bg-white rounded-lg shadow p-5 overflow-x-auto">
        <h2 className="font-semibold text-gray-800 mb-3">発注明細</h2>
        <table className="w-full text-sm whitespace-nowrap">
          <thead className="text-gray-500 text-xs uppercase bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left">商品名</th>
              <th className="px-3 py-2 text-left">種別</th>
              <th className="px-3 py-2 text-left">酒米</th>
              <th className="px-3 py-2 text-center">精米歩合</th>
              <th className="px-3 py-2 text-center">種類</th>
              <th className="px-3 py-2 text-center">アルコール</th>
              <th className="px-3 py-2 text-center">容量</th>
              <th className="px-3 py-2 text-right">小売値</th>
              <th className="px-3 py-2 text-right">卸売値</th>
              <th className="px-3 py-2 text-center">ロット</th>
              <th className="px-3 py-2 text-center w-8"></th>
              <th className="px-3 py-2 text-right">ケース数</th>
              <th className="px-3 py-2 text-right">小計</th>
            </tr>
          </thead>
          <tbody>
            {displayItems.map((item) => {
              const lot = getLot(item);
              const qty = currentQtys[item.id] ?? item.requestedQty;
              const jan = item.volume === "1800ml" ? item.product?.jan1800 : item.volume === "720ml" ? item.product?.jan720 : item.product?.janOther;
              return (
                <Fragment key={item.id}>
                <tr className="border-t border-gray-100">
                  <td className="px-3 py-2 font-medium" title={item.productName ?? item.product?.name ?? ""}>
                    {(() => { const n = item.productName ?? item.product?.name ?? "—"; return n.length > 8 ? n.slice(0, 8) + "..." : n; })()}
                  </td>
                  <td className="px-3 py-2 text-gray-500 text-xs">{item.productCategory ?? item.product?.category ?? "—"}</td>
                  <td className="px-3 py-2 text-gray-500 text-xs">{item.productSakaMai ?? item.product?.sakaMai ?? "—"}</td>
                  <td className="px-3 py-2 text-center text-gray-500 text-xs">{item.productSeimaiWari ?? item.product?.seimaiWari ?? "—"}</td>
                  <td className="px-3 py-2 text-center text-gray-500 text-xs">{item.product?.kind ?? "—"}</td>
                  <td className="px-3 py-2 text-center text-gray-500 text-xs">{item.productAlcohol ?? item.product?.alcohol ?? "—"}</td>
                  <td className="px-3 py-2 text-center">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${item.volume === "1800ml" ? "bg-amber-100 text-amber-700" : item.volume === "720ml" ? "bg-sky-100 text-sky-700" : "bg-purple-100 text-purple-700"}`}>{item.volume ?? "—"}</span>
                  </td>
                  <td className="px-3 py-2 text-right">¥{item.unitPrice.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {(() => {
                      const wp = getWholesalePrice(item);
                      return wp != null ? `¥${wp.toLocaleString()}` : "—";
                    })()}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {item.volume === "1800ml" ? (item.product?.unit1800 ?? "—") : item.volume === "720ml" ? (item.product?.unit720 ?? "—") : (item.product?.unitOther ?? "—")}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {(item.product?.description || item.product?.imageUrl) && (
                      <button onClick={() => setDescModal({ name: item.productName ?? item.product?.name ?? "—", description: item.product?.description ?? "", imageUrl: item.product?.imageUrl ?? null })}
                        className="w-5 h-5 rounded-full bg-blue-100 text-blue-600 text-xs font-bold hover:bg-blue-200 transition">?</button>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {editing ? (
                      <input
                        type="number" min="1"
                        max={(() => { const s = item.volume === "1800ml" ? item.product?.stock1800 : item.product?.stock720; return s != null && s > 0 ? s : undefined; })()}
                        value={editQtys[item.id] ?? item.requestedQty}
                        onChange={(e) => {
                          const s = item.volume === "1800ml" ? item.product?.stock1800 : item.product?.stock720;
                          let v = Math.max(1, parseInt(e.target.value) || 1);
                          if (s != null && s > 0) v = Math.min(v, s);
                          setEditQtys((p) => ({ ...p, [item.id]: v }));
                        }}
                        className="w-16 text-right border border-blue-300 rounded px-2 py-0.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                      />
                    ) : (order.cancelled || item.order?.status === "CANCELLED") ? (
                      <span className="text-red-500 text-xs font-bold">キャンセル</span>
                    ) : (
                      qty
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {(order.cancelled || item.order?.status === "CANCELLED") ? "—" : (() => { const wp = getWholesalePrice(item); return wp != null ? `¥${(qty * lot * wp).toLocaleString()}` : "—"; })()}
                  </td>
                </tr>
                {jan && (
                  <tr>
                    <td colSpan={12} className="px-3 pb-2 text-xs text-gray-400">JANコード：{jan}</td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot className="bg-gray-50">
            <tr>
              <td colSpan={11} className="px-3 py-2 text-right font-semibold text-gray-700">合計</td>
              <td className="px-3 py-2 text-right font-bold text-gray-900">¥{total.toLocaleString()}</td>
            </tr>
            <tr>
              <td colSpan={11} className="px-3 py-2 text-right text-gray-600 text-sm">消費税（10%）</td>
              <td className="px-3 py-2 text-right text-gray-800 text-sm">¥{Math.floor(total * 0.1).toLocaleString()}</td>
            </tr>
            <tr className="border-t border-gray-200">
              <td colSpan={11} className="px-3 py-2 text-right font-bold text-gray-800">税込合計</td>
              <td className="px-3 py-2 text-right font-bold text-gray-900">¥{Math.floor(total * 1.1).toLocaleString()}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* 備考 */}
      <div className="bg-white rounded-lg shadow p-5">
        <h2 className="font-semibold text-gray-800 mb-2">メッセージ</h2>
        {editing ? (
          <textarea
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            rows={3}
            placeholder="メッセージを入力"
            className="w-full border border-blue-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
          />
        ) : (
          <p className="text-sm text-gray-600 whitespace-pre-wrap">{order.notes || "—"}</p>
        )}
      </div>

      {/* 酒蔵からの返答 */}
      {order.adminReply && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-5">
          <h2 className="font-semibold text-blue-800 mb-2">酒蔵からの返答</h2>
          <p className="text-sm text-blue-900 whitespace-pre-wrap">{order.adminReply}</p>
        </div>
      )}

    </div>

    {descModal && (
      <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setDescModal(null)}>
        <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full space-y-3" onClick={(e) => e.stopPropagation()}>
          <h3 className="font-bold text-gray-900">{descModal.name}</h3>
          {descModal.imageUrl && (
            isPdfUrl(descModal.imageUrl) ? (
              <a href={descModal.imageUrl} target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-blue-600 hover:underline">
                <span className="text-xl">📄</span>PDFを開く
              </a>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={descModal.imageUrl} alt={descModal.name}
                onClick={() => setZoomImage(descModal.imageUrl)}
                className="w-full max-h-64 object-cover rounded-lg cursor-zoom-in" />
            )
          )}
          {descModal.description && (
            <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{descModal.description}</p>
          )}
          <button onClick={() => setDescModal(null)} className="w-full py-2 rounded-lg text-sm font-bold text-white" style={{ background: "#1e3a8a" }}>閉じる</button>
        </div>
      </div>
    )}

    {zoomImage && (
      <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-4" onClick={() => setZoomImage(null)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={zoomImage} alt="" className="max-w-full max-h-full object-contain cursor-zoom-out" />
      </div>
    )}
    </>
  );
}
