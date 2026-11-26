// app/s/[slug]/page.tsx
//
// THE SHOP LINK. This is where a buyer lands from the seller's link: a CHAT with the
// shop's assistant, not a payment page. (Sellers with a single fixed product can still
// share its payment page, /pay/<slug>.) Public, no login.
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopBySlug, searchItems, shopInfo } from "@/lib/shop";
import { ShopShell } from "@/components/shop/shop-shell";
import { ShopChat } from "@/components/shop/shop-chat";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shop = await getShopBySlug(createAdminClient(), slug);
  return { title: shop ? (shop.shop_name ?? shop.business_name ?? "Shop") : "Shop" };
}

export default async function ShopPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ canceled?: string; failed?: string }>;
}) {
  const { slug } = await params;
  const { canceled, failed } = await searchParams;

  const db = createAdminClient();
  const shop = await getShopBySlug(db, slug);
  if (!shop) notFound();

  // The catalog for the "Catalog" sheet and the suggestion chips (the assistant searches it itself).
  const items = await searchItems(db, shop.id, undefined, 60);

  return (
    <ShopShell>
      <ShopChat shop={shopInfo(shop)} items={items} notice={failed ? "failed" : canceled ? "canceled" : null} />
    </ShopShell>
  );
}
