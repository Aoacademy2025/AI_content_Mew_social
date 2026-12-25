"use client";

import Link from "next/link";
import { createFonts } from "@/components/create/create-font";
import { KitIcon, Lettering } from "@/components/create/kit";
import { anuphan } from "@/components/layout/poster/poster-font";
import { lockedWords, type LockedReason } from "@/app/(dashboard)/brands/_components/BrandVisualLockedPreview";
import { cn } from "@/lib/utils";
import { StampCat } from "./art";
import { PaperTabs } from "@/components/style-community/paper-tabs";
import "./brands.css";

/** Brands are closed for this account: why, and what they are for. */
export default function BrandsLocked({ reason }: { reason: LockedReason }) {
  const { title, description } = lockedWords(reason);
  return (
    <div className={cn("ve-no-padding pk bw", anuphan.variable, createFonts)} data-brands-page="closed">
      <div className="bw-view">
        <div className="bw-page">
          <header className="bw-top">
            <h1 className="pk-tt red sm" aria-label="แบรนด์ของฉัน"><Lettering rows={["แบรนด์ของฉัน"]} /></h1>
            <PaperTabs here="brands" />
          </header>
          <div className="bw-closed">
            <section>
              <h2>{title}</h2>
              <p>{description}</p>
              <Link href="/dashboard" className="pk-b2"><KitIcon name="back" />กลับไปสร้างคลิป</Link>
            </section>
            <section>
              <StampCat className="bw-cat-still" />
              <h3>มีแบรนด์แล้วทำอะไรได้</h3>
              <ul>
                <li>เก็บโลโก้ สี และแนวภาพของแต่ละแบรนด์</li>
                <li>ทุกคลิปได้อารมณ์ภาพและสีเดียวกัน</li>
                <li>ภาพ AI กับคลิปใช้แนวภาพเดียวกัน</li>
              </ul>
              <p>เปิดหน้านี้ไม่ใช้เครดิต เครดิตถูกใช้เมื่อคุณยืนยันทำภาพเท่านั้น และคืนให้เองถ้าทำไม่สำเร็จ</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
