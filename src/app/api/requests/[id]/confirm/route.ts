import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nextOrderSequence, datePrefix, seqFromRequestNumber } from "@/lib/orderSequence";
import { sendOrderConfirmationEmail } from "@/lib/mailer";

type WholesalePriceProduct = {
  wholesalePrice1800: number | null;
  wholesalePrice720: number | null;
  wholesalePriceOther: number | null;
} | null | undefined;

// 確定時点の卸売値をスナップショットする（後で商品マスタの価格が変わっても過去の受注表示は変わらないようにする）
function wholesalePriceFor(product: WholesalePriceProduct, volume: string | null): number | null {
  if (!product) return null;
  if (volume === "1800ml") return product.wholesalePrice1800 ?? null;
  if (volume === "720ml") return product.wholesalePrice720 ?? null;
  return product.wholesalePriceOther ?? null;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const request = await prisma.orderRequest.findUnique({
    where: { id: Number(id) },
    include: {
      items: { include: { product: true } },
      customer: { select: { name: true, company: true, address: true, phone: true, faxNumber: true, email: true } },
      company: { select: { name: true, setting: { select: { companyName: true } } } },
    },
  });
  if (!request) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (request.status === "CONFIRMED") return NextResponse.json({ error: "すでに確定済みです" }, { status: 400 });

  const { confirmedItems, notes, deliveryDate, adminReply } = await req.json() as {
    confirmedItems: { requestItemId: number; confirmedQty: number; unitPrice: number }[];
    notes?: string;
    deliveryDate?: string;
    adminReply?: string;
  };

  // 販売数0（在庫なし）の商品も Order として残す（受注管理から消えないようにするため）
  const validItems = confirmedItems;
  const itemMap = Object.fromEntries(request.items.map((i) => [i.id, i]));

  // confirmedQty と、確定時点の卸売値スナップショットを全商品に保存（0 含む）
  await Promise.all(
    confirmedItems.map((i) => {
      const ri = itemMap[i.requestItemId];
      return prisma.requestItem.update({
        where: { id: i.requestItemId },
        data: { confirmedQty: i.confirmedQty, wholesalePrice: wholesalePriceFor(ri?.product, ri?.volume ?? null) },
      });
    })
  );

  // 商品ごとに 1 Order を作成（Order.requestId で OrderRequest と紐づける）
  const createdOrders: { orderNumber: string; orderId: number }[] = [];

  for (let idx = 0; idx < validItems.length; idx++) {
    const i = validItems[idx];
    const ri = itemMap[i.requestItemId];
    const lotStr = ri.volume === "1800ml" ? ri.product?.unit1800 : ri.product?.unit720;
    const lot = parseInt(lotStr ?? "1") || 1;
    const totalAmount = i.confirmedQty * lot * i.unitPrice;
    // 1商品目は REQ の連番をそのまま流用（REQ-0025 → ORD-0025）
    // 2商品目以降は新しい連番を発行
    const seq = idx === 0 ? seqFromRequestNumber(request.requestNumber) : await nextOrderSequence();
    const orderNumber = `ORD-${datePrefix()}-${seq}`;

    const order = await prisma.order.create({
      data: {
        orderNumber,
        companyId:   request.companyId,
        customerId:  request.customerId,
        requestId:   request.id,
        totalAmount,
        notes:           notes || request.notes || null,
        deliveryDate:    deliveryDate ? new Date(deliveryDate) : null,
        customerName:    request.customer?.name       ?? null,
        customerCompany: request.customer?.company    ?? null,
        customerAddress: request.customer?.address    ?? null,
        customerPhone:   request.customer?.phone      ?? null,
        customerFax:     request.customer?.faxNumber  ?? null,
        customerEmail:   request.customer?.email      ?? null,
        items: {
          create: [{
            ...(ri.productId ? { product: { connect: { id: ri.productId } } } : {}),
            productName:       ri.productName       ?? ri.product?.name       ?? null,
            productCategory:   ri.productCategory   ?? ri.product?.category   ?? null,
            productSakaMai:    ri.productSakaMai    ?? ri.product?.sakaMai    ?? null,
            productSeimaiWari: ri.productSeimaiWari ?? ri.product?.seimaiWari ?? null,
            productAlcohol:    ri.productAlcohol    ?? ri.product?.alcohol    ?? null,
            quantity:  i.confirmedQty,
            unitPrice: i.unitPrice,
            wholesalePrice: wholesalePriceFor(ri.product, ri.volume ?? null),
            volume:    ri.volume ?? null,
          }],
        },
      },
    });

    // RequestItem に対応 Order を紐づけ
    await prisma.requestItem.update({
      where: { id: i.requestItemId },
      data: { orderId: order.id },
    });

    createdOrders.push({ orderNumber: order.orderNumber, orderId: order.id });
  }

  // OrderRequest を確定済みに更新
  await prisma.orderRequest.update({
    where: { id: Number(id) },
    data: {
      status:      "CONFIRMED",
      confirmedAt: new Date(),
      adminReply:  adminReply || null,
      requestedAt: request.requestedAt,
    },
  });

  // 確定メールをポータル会員に送信（在庫なし含む）
  let emailError: string | null = null;
  const customerEmail = request.customer?.email;
  if (customerEmail) {
    // 在庫なしの場合は全商品をqty=0で送信、通常確定は確定済み商品のみ
    const emailItems = (createdOrders.length > 0 ? validItems : confirmedItems).map((i) => {
      const ri = itemMap[i.requestItemId];
      return {
        productName: ri.productName ?? ri.product?.name ?? "—",
        category:    ri.productCategory ?? ri.product?.category ?? null,
        sakaMai:     ri.productSakaMai  ?? ri.product?.sakaMai  ?? null,
        volume:      ri.volume ?? null,
        qty:         i.confirmedQty,
      };
    });
    const orderNumberStr = createdOrders.length > 0
      ? createdOrders.map((o) => o.orderNumber).join(", ")
      : request.requestNumber;
    console.log(`[注文確定] メール送信開始 to=${customerEmail} at=${new Date().toISOString()}`);
    try {
      await sendOrderConfirmationEmail({
        to:           customerEmail,
        customerName: request.customer?.name ?? "",
        orderNumber:  orderNumberStr,
        breweryName:  request.company?.setting?.companyName ?? "",
        items:        emailItems,
        adminReply:   adminReply || null,
      });
      console.log(`[注文確定] メール送信完了 at=${new Date().toISOString()}`);
    } catch (e) {
      emailError = e instanceof Error ? e.message : String(e);
      console.error(`[注文確定] メール送信失敗 error=${emailError} at=${new Date().toISOString()}`);
    }
  }

  return NextResponse.json(
    {
      orderNumbers: createdOrders.map((o) => o.orderNumber),
      orderId: createdOrders[0]?.orderId ?? null,
      ...(emailError ? { emailError: "注文は確定しましたが、確認メールの送信に失敗しました" } : {}),
    },
    { status: 201 }
  );
}
