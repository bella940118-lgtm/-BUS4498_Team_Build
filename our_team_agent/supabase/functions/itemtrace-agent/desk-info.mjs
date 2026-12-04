export async function loadDeskInfo(db) {
  const {data,error}=await db.from('itemtrace_settings').select('key,text_value')
    .in('key',['desk_location','desk_phone','desk_hours']);
  if (error) throw new Error('Pickup counter details unavailable');
  const values=Object.fromEntries((data||[]).map(row=>[row.key,row.text_value]));
  if (!values.desk_location || !values.desk_phone || !values.desk_hours) throw new Error('Pickup counter details incomplete');
  return {location:values.desk_location,phone:values.desk_phone,hours:values.desk_hours};
}

export function pickupEmailBody(desk,itemType='item') {
  return `Claim confirmation for ${itemType}. Your item is ready for in-person pickup. Please bring your student ID or government ID to the lost and found counter.\n\nLocation: ${desk.location}\nPhone: ${desk.phone}\nHours: ${desk.hours}\n\nThe other person's contact details remain private.`;
}
