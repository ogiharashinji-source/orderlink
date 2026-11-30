"use client";
import React, { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { downloadCsv } from "@/lib/csv";

type OrderItem = {
  id: number;
  quantity: number;
  unitPrice: number;
  volume: string | null;
  productName: string | null;
  productCategory: string | null;
  productSakaMai: string | null;
  productSeimaiWari: string | null;
  productAlcohol: string | null;
  product: { name: string; unit1800: string | null; unit720: string | null; unitOther: string | null; category: string | null; sakaMai: string | null; seimaiWari: string | null; alcohol: string | null; kind: string | null; wholesalePrice1800: number | null; wholesalePrice720: number | null; wholesalePriceOther: number | null } | null;
};

type Order = {
  id: number;
  orderNumber: string;
  status: string;
  totalAmount: number;
  orderDate: string;
  notes: string | null;
  customerName: string | null;
  customerCompany: string | null;
  customer: { name: string; company: string | null; memberNumber: string | null } | null;
  items: OrderItem[];
};

const oneMonthAgo = () => {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 10);
};

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [dateFrom, setDateFrom] = useState(oneMonthAgo());
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filterSale, setFilterSale] = useState(false);
  const [filterUnsold, setFilterUnsold] = useState(false);
  const [filter720, setFilter720] = useState(false);
  const [filter1800, setFilter1800] = useState(false);
  const router = useRouter();
  const [productPicker, setProductPicker] = useState<{ id: number; name: string; category: string | null; sakaMai: string | null; seimaiWari: string | null; kind: string | null; price1800: number | null; price720: number | null; priceOther: number | null; volumeOther: string | null }[] | null>(null);

  const handleSearchClick = () => {
    if (search.trim()) { setQuery(search.trim()); return; }
    fetch("/api/products").then((r) => r.json()).then((list) => setProductPicker(Array.isArray(list) ? list : []));
  };

  const selectProduct = (name: string) => {
    setSearch(name);
    setQuery(name);
    setProductPicker(null);
  };

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    if (query) params.set("q", query);
    fetch(`/api/orders?${params}`).then((r) => r.json()).then(setOrders);
  }, [dateFrom, dateTo, query]);

  useEffect(() => { load(); }, [load]);

  const hasActiveFilter = filterSale || filterUnsold;
  const hasVolumeFilter = filter720 || filter1800;
  const matchesFilter = (o: Order, item: OrderItem) => {
    if (hasVolumeFilter) {
      const volumeOk = (filter720 && item.volume === "720ml") || (filter1800 && item.volume === "1800ml");
      if (!volumeOk) return false;
    }
    if (!hasActiveFilter) return true;
    const cancelled = o.status === "CANCELLED";
    if (filterSale && !cancelled && item.quantity >= 1) return true;
    if (filterUnsold && (cancelled || item.quantity === 0)) return true;
    return false;
  };

  const handleCsvExport = () => {
    const header = ["受注日", "会員コード", "会社名", "商品", "種別", "酒米", "容量", "小売値", "卸売値", "ロット", "販売数", "税込合計", "備考"];
    const rows: (string | number | null)[][] = [];
    orders.forEach((o) => {
      const date = new Date(o.orderDate).toLocaleDateString("ja-JP");
      const memberCodeRaw = o.customer?.memberNumber ?? "";
      const memberCode = memberCodeRaw ? `="${memberCodeRaw}"` : "";
      const seller = o.customerName ?? o.customer?.name ?? "";
      o.items.filter((item) => matchesFilter(o, item)).forEach((item) => {
        const productName = item.productName ?? item.product?.name ?? "";
        const category = item.productCategory ?? item.product?.category ?? "";
        const sakaMai = item.productSakaMai ?? item.product?.sakaMai ?? "";
        const volume = item.volume ?? "";
        const retailPrice = item.unitPrice;
        const wholesalePrice = item.volume === "1800ml"
          ? (item.product?.wholesalePrice1800 ?? "")
          : item.volume === "720ml"
          ? (item.product?.wholesalePrice720 ?? "")
          : (item.product?.wholesalePriceOther ?? "");
        const lot = parseInt(
          item.volume === "1800ml" ? (item.product?.unit1800 ?? "1")
          : item.volume === "720ml" ? (item.product?.unit720 ?? "1")
          : (item.product?.unitOther ?? "1")
        ) || 1;
        const wp = typeof wholesalePrice === "number" ? wholesalePrice : 0;
        const cancelled = o.status === "CANCELLED";
        const taxIncTotal = (cancelled || item.quantity === 0) ? "" : wp > 0 ? Math.floor(item.quantity * lot * wp * 1.1) : "";
        const salesQty = cancelled ? "キャンセル" : item.quantity;
        rows.push([date, memberCode, seller, productName, category, sakaMai, volume, retailPrice, wholesalePrice, lot, salesQty, taxIncTotal, o.notes ?? ""]);
      });
    });
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(`注文一覧_${date}.csv`, [header, ...rows]);
  };

  // 佐川急便用CSV: 会社コードごとに数量・税込金額を合計して出力
  const handleSagawaCsvExport = () => {
    type Agg = { code: string; qty: number; taxInc: number };
    const map = new Map<string, Agg>();
    const orderedKeys: string[] = [];

    orders.forEach((o) => {
      const cancelled = o.status === "CANCELLED";
      const memberCode = o.customer?.memberNumber ?? "";
      const key = memberCode || `name:${o.customerName ?? o.customer?.name ?? ""}`;
      if (!map.has(key)) {
        map.set(key, { code: memberCode, qty: 0, taxInc: 0 });
        orderedKeys.push(key);
      }
      const entry = map.get(key)!;

      o.items.filter((item) => matchesFilter(o, item)).forEach((item) => {
        if (cancelled || item.quantity === 0) return;
        const lot = parseInt(
          item.volume === "1800ml" ? (item.product?.unit1800 ?? "1")
          : item.volume === "720ml" ? (item.product?.unit720 ?? "1")
          : (item.product?.unitOther ?? "1")
        ) || 1;
        const wp = item.volume === "1800ml"
          ? item.product?.wholesalePrice1800
          : item.volume === "720ml"
          ? item.product?.wholesalePrice720
          : item.product?.wholesalePriceOther;
        const wholesale = typeof wp === "number" ? wp : 0;
        entry.qty += item.quantity;
        if (wholesale > 0) entry.taxInc += Math.floor(item.quantity * lot * wholesale * 1.1);
      });
    });

    const header = ["会社コード", "数量", "税込金額合計"];
    const sortedKeys = orderedKeys
      .filter((key) => map.get(key)!.qty !== 0) // キャンセルのみ・数量0の会社は出力しない
      .sort((a, b) => {
        const codeA = map.get(a)!.code;
        const codeB = map.get(b)!.code;
        const numA = codeA && /^\d+$/.test(codeA) ? parseInt(codeA) : Infinity;
        const numB = codeB && /^\d+$/.test(codeB) ? parseInt(codeB) : Infinity;
        return numA - numB;
      });
    const rows: (string | number)[][] = sortedKeys.map((key) => {
      const e = map.get(key)!;
      const codeCell = e.code ? `="${e.code}"` : "";
      return [codeCell, e.qty, e.taxInc];
    });

    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(`佐川急便用CSV_${date}.csv`, [header, ...rows]);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-bold text-gray-900 mr-2">受注管理</h1>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <span className="text-gray-500 text-sm">〜</span>
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setQuery(search)}
          placeholder="会社名・商品名で検索..."
          style={{ width: "220px" }}
          className="border border-gray-300 rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button onClick={handleSearchClick} className="bg-gray-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-700">検索</button>
        {query && <button onClick={() => { setSearch(""); setQuery(""); }} className="text-sm text-gray-500 hover:text-gray-700 px-2">クリア</button>}
        <label className="flex items-center gap-1.5 text-sm text-gray-700 ml-2 cursor-pointer">
          <input type="checkbox" checked={filterSale} onChange={(e) => setFilterSale(e.target.checked)} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer" />
          販売
        </label>
        <label className="flex items-center gap-1.5 text-sm text-gray-700 cursor-pointer">
          <input type="checkbox" checked={filterUnsold} onChange={(e) => setFilterUnsold(e.target.checked)} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer" />
          未販売
        </label>
        <label className="flex items-center gap-1.5 text-sm text-gray-700 ml-2 cursor-pointer">
          <input type="checkbox" checked={filter720} onChange={(e) => setFilter720(e.target.checked)} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer" />
          720
        </label>
        <label className="flex items-center gap-1.5 text-sm text-gray-700 cursor-pointer">
          <input type="checkbox" checked={filter1800} onChange={(e) => setFilter1800(e.target.checked)} className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer" />
          1800
        </label>
        <div className="flex-1" />
        <button onClick={handleCsvExport} className="border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-50 shrink-0">
          CSV出力
        </button>
        <button onClick={handleSagawaCsvExport} className="border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-50 shrink-0">
          佐川CSV
        </button>
      </div>

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="w-full text-sm whitespace-nowrap">
          <thead className="bg-gray-50 text-gray-600 uppercase text-xs">
            <tr>
              <th className="px-4 py-3 text-center">受注日時</th>
              <th className="px-4 py-3 text-left">会社名</th>
              <th className="px-4 py-3 text-left w-80">商品</th>
              <th className="px-2 py-3 text-left">種別</th>
              <th className="px-2 py-3 text-left">酒米</th>
              <th className="px-2 py-3 text-center">精米歩合</th>
              <th className="px-2 py-3 text-left">種類</th>
              <th className="px-4 py-3 text-center">容量</th>
              <th className="px-4 py-3 text-center">小売値</th>
              <th className="px-4 py-3 text-center">卸売値</th>
              <th className="px-4 py-3 text-center">ロット</th>
              <th className="px-4 py-3 text-center">販売数</th>
              <th className="px-4 py-3 text-left">備考</th>
              <th className="px-4 py-3 text-center">操作</th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              const rowCount = orders.reduce((sum, o) => sum + o.items.filter((item) => matchesFilter(o, item)).length, 0);
              if (rowCount === 0) {
                return (
                  <tr>
                    <td colSpan={14} className="text-center py-12 text-gray-400">受注データがありません</td>
                  </tr>
                );
              }
              return orders.map((o, orderIdx) => (
                <React.Fragment key={o.id}>
                  {o.items.filter((item) => matchesFilter(o, item)).map((item) => {
                    const rowBg = orderIdx % 2 === 1 ? "bg-gray-50" : "bg-white";
                    return (
                    <tr
                      key={item.id}
                      className={`border-t border-gray-100 ${rowBg} border-b border-b-gray-200`}
                    >
                      {/* 受注日時 */}
                      <td className="px-4 py-3 text-gray-500 text-center whitespace-nowrap">
                        {new Date(o.orderDate).toLocaleDateString("ja-JP")}
                        <div className="mt-0.5">
                          {new Date(o.orderDate).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}
                        </div>
                      </td>

                      {/* 会社名 */}
                      <td className="px-4 py-3 text-left">
                        {(() => { const n = o.customerName ?? o.customer?.name ?? "—"; return <div className="text-gray-900" title={n}>{n.length > 12 ? n.slice(0, 12) + "…" : n}</div>; })()}
                      </td>

                      {/* 商品名 */}
                      <td className="px-4 py-3 text-left text-gray-800" title={item.productName ?? item.product?.name ?? ""}>
                        {(() => { const n = item.productName ?? item.product?.name ?? "—"; return n.length > 8 ? n.slice(0, 8) + "..." : n; })()}
                      </td>

                      {/* 種別 */}
                      <td className="px-2 py-3 text-left text-gray-500 text-xs">{item.productCategory ?? item.product?.category ?? "—"}</td>

                      {/* 酒米 */}
                      <td className="px-2 py-3 text-left text-gray-500 text-xs">{item.productSakaMai ?? item.product?.sakaMai ?? "—"}</td>
                      {/* 精米歩合 */}
                      <td className="px-2 py-3 text-center text-gray-500 text-xs">{item.productSeimaiWari ?? item.product?.seimaiWari ?? "—"}</td>

                      {/* 種類 */}
                      <td className="px-2 py-3 text-left text-gray-500 text-xs">{item.product?.kind ?? "—"}</td>

                      {/* 容量 */}
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <span className={`text-xs font-bold px-2 py-1 rounded-full ${item.volume === "1800ml" ? "bg-amber-100 text-amber-700" : item.volume === "720ml" ? "bg-sky-100 text-sky-700" : "bg-purple-100 text-purple-700"}`}>{item.volume ? item.volume.replace(/ml$/i, "") : "—"}</span>
                      </td>

                      {/* 小売値 */}
                      <td className="px-4 py-3 text-center text-sm text-gray-700">
                        ¥{item.unitPrice.toLocaleString()}
                      </td>

                      {/* 卸売値 */}
                      <td className="px-4 py-3 text-center text-sm text-gray-700">
                        {(() => {
                          const wp = item.volume === "1800ml"
                            ? item.product?.wholesalePrice1800
                            : item.volume === "720ml"
                            ? item.product?.wholesalePrice720
                            : item.product?.wholesalePriceOther;
                          return wp != null ? `¥${wp.toLocaleString()}` : "—";
                        })()}
                      </td>

                      {/* ロット */}
                      <td className="px-4 py-3 text-center text-sm text-gray-700">
                        {item.volume === "1800ml" ? (item.product?.unit1800 ?? "—") : item.volume === "720ml" ? (item.product?.unit720 ?? "—") : (item.product?.unitOther ?? "—")}
                      </td>

                      {/* 販売数 */}
                      <td className="px-4 py-3 text-center font-semibold text-gray-700">
                        {o.status === "CANCELLED"
                          ? <span className="text-xs font-bold text-red-500">キャンセル</span>
                          : item.quantity === 0
                          ? <span className="text-red-500 font-bold">0</span>
                          : item.quantity}
                      </td>


                      {/* 備考 + 操作（各行に表示） */}
                      <td className="px-4 py-3 text-center">
                        <span className="text-gray-500 text-xs max-w-[80px] truncate block mx-auto">
                          {o.notes ? (o.notes.length > 10 ? o.notes.slice(0, 10) + "…" : o.notes) : ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button onClick={() => router.push(`/orders/${o.id}`)} className="text-blue-600 hover:underline text-xs whitespace-nowrap">詳細</button>
                      </td>
                    </tr>
                  );})}
                </React.Fragment>
              ));
            })()}
          </tbody>
        </table>
      </div>
      {productPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setProductPicker(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[70vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b">
              <h2 className="font-bold text-gray-900">商品を選択</h2>
              <button onClick={() => setProductPicker(null)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
            </div>
            <div className="overflow-y-auto">
              {productPicker.length === 0 ? (
                <p className="px-5 py-6 text-sm text-gray-500 text-center">登録されている商品がありません</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-600 sticky top-0">
                    <tr>
                      <th className="px-4 py-2 text-left">商品名</th>
                      <th className="px-4 py-2 text-left">種別</th>
                      <th className="px-4 py-2 text-left">酒米</th>
                      <th className="px-4 py-2 text-center">精米歩合</th>
                      <th className="px-4 py-2 text-left">種類</th>
                      <th className="px-4 py-2 text-left">容量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productPicker.map((p) => (
                      <tr key={p.id} onClick={() => selectProduct(p.name)} className="border-t cursor-pointer hover:bg-blue-50">
                        <td className="px-4 py-2.5 font-medium text-gray-900">{p.name}</td>
                        <td className="px-4 py-2.5 text-gray-600">{p.category ?? "—"}</td>
                        <td className="px-4 py-2.5 text-gray-600">{p.sakaMai ?? "—"}</td>
                        <td className="px-4 py-2.5 text-center text-gray-600">{p.seimaiWari ?? "—"}</td>
                        <td className="px-4 py-2.5 text-gray-600">{p.kind ?? "—"}</td>
                        <td className="px-4 py-2.5">
                          {(() => {
                            const vols: string[] = [];
                            if (p.price1800 != null) vols.push("1800ml");
                            if (p.price720 != null) vols.push("720ml");
                            if (p.priceOther != null && p.volumeOther) vols.push(p.volumeOther.endsWith("ml") ? p.volumeOther : `${p.volumeOther}ml`);
                            if (vols.length === 0) return <span className="text-gray-600">—</span>;
                            return (
                              <div className="flex flex-wrap gap-1">
                                {vols.map((v) => (
                                  <span key={v} className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${v === "1800ml" ? "bg-amber-100 text-amber-700" : v === "720ml" ? "bg-sky-100 text-sky-700" : "bg-purple-100 text-purple-700"}`}>{v}</span>
                                ))}
                              </div>
                            );
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
