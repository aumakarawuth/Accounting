// สร้างข้อความ QR พร้อมเพย์ (มาตรฐาน EMVCo / Thai QR)
function tlv(id, value) { return id + String(value.length).padStart(2, '0') + value; }

export function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function promptpayPayload(id, amount) {
  const digits = String(id).replace(/\D/g, '');
  const target = digits.length >= 13
    ? tlv('02', digits)                                        // เลขบัตรประชาชน / เลขผู้เสียภาษี
    : tlv('01', ('0000000000000' + digits.replace(/^0/, '66')).slice(-13)); // เบอร์มือถือ
  let p = tlv('00', '01') + tlv('01', amount ? '12' : '11')
    + tlv('29', tlv('00', 'A000000677010111') + target)
    + tlv('58', 'TH') + tlv('53', '764');
  if (amount) p += tlv('54', Number(amount).toFixed(2));
  p += '6304';
  return p + crc16(p);
}
