"use client";

/** โปรไฟล์: the name and the picture. */
import { KitIcon } from "@/components/create/kit";
import type { MeUserShape } from "./classic-settings";
import { useProfile } from "./profile-settings";
import { MainButton } from "./se-parts";

export default function ProfileSection({ me }: { me: MeUserShape }) {
  const { name, setName, initials, displayAvatar, pendingAvatar, loading, fileRef, handleFileChange, handleSubmit } = useProfile(me);
  return (
    <form className="se-form" onSubmit={handleSubmit}>
      <div className="se-face">
        {/* eslint-disable-next-line @next/next/no-img-element -- a picture the person chose, kept as data */}
        {displayAvatar ? <img src={displayAvatar} alt="รูปโปรไฟล์ของคุณ" /> : <span aria-hidden="true">{initials}</span>}
        <div>
          <button type="button" className="pk-b2" onClick={() => fileRef.current?.click()}><KitIcon name="up" />เลือกรูปโปรไฟล์</button>
          <input ref={fileRef} type="file" accept="image/*" hidden aria-label="ไฟล์รูปโปรไฟล์" onChange={handleFileChange} />
          <p className="se-quiet" role="status">{pendingAvatar ? "ยังไม่ได้บันทึกรูปใหม่ กดบันทึกด้านล่าง" : "รองรับ JPG, PNG หรือ GIF ขนาดไม่เกิน 2MB"}</p>
        </div>
      </div>
      <label className="se-field"><b>ชื่อที่แสดง</b><input className="se-in" type="text" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="se-field"><b>อีเมลบัญชี</b><span className="se-fixed">{me.email || "ไม่มีอีเมล"}</span></div>
      <p className="se-quiet">รหัสผ่านและการเข้าสู่ระบบดูแลโดย Clerk</p>
      <div className="se-acts"><MainButton type="submit" icon="ok" disabled={loading}>{loading ? "กำลังบันทึก" : "บันทึก"}</MainButton></div>
    </form>
  );
}
