import {ITEMTRACE_SUPABASE_URL,ITEMTRACE_PUBLISHABLE_KEY} from './itemtrace-config.mjs';
import {displayLocation,displayReportId,displayStatus,statusBadgeClass} from './display.mjs';
import {boardOptions,canRequestPublicClaim,categoryCounts,filterBoardItems} from './browse-data.mjs';

const grid=document.querySelector('#item-grid');
const count=document.querySelector('#result-count');
const errorBox=document.querySelector('#board-error');
const activeFilters=document.querySelector('#active-filters');
const filterPanel=document.querySelector('.board-filter-panel');
const desktopFilters=window.matchMedia('(min-width:769px)');
const claimDialog=document.querySelector('#claim-dialog');
const claimForm=document.querySelector('#claim-form');
const claimSubmit=document.querySelector('#claim-submit');
const claimStatus=document.querySelector('#claim-status');
let claimItem=null;
filterPanel.open=desktopFilters.matches;
desktopFilters.addEventListener('change',event=>{filterPanel.open=event.matches;});
const controls={query:document.querySelector('#filter-query'),category:document.querySelector('#filter-category'),
  location:document.querySelector('#filter-location'),reportType:document.querySelector('#filter-type'),
  status:document.querySelector('#filter-status'),sort:document.querySelector('#sort-order')};
let initialCategory=new URLSearchParams(location.search).get('category') || '';
let reports=[];

async function publicAction(action,fields={}) {
  const response=await fetch(`${ITEMTRACE_SUPABASE_URL}/functions/v1/itemtrace-agent`,{
    method:'POST',headers:{apikey:ITEMTRACE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({action,...fields}),
  });
  const body=await response.json();
  if (!response.ok || !body.ok) throw new Error(body.reasons?.join('; ') || 'The request could not be completed');
  return body;
}

async function openClaim(item) {
  claimItem=item;
  claimForm.reset();claimForm.hidden=false;claimSubmit.disabled=true;
  claimStatus.textContent='Loading counter information…';
  document.querySelector('#claim-item-name').textContent=item.item_type;
  document.querySelector('#claim-item-id').textContent=displayReportId(item.report_id);
  document.querySelector('#claim-item-location').textContent=displayLocation(item.location,item.location_details) || 'Location not provided';
  document.querySelector('#claim-item-date').textContent=[item.occurred_on,item.occurred_at].filter(Boolean).join(' · ') || 'Date not provided';
  const photo=document.querySelector('#claim-item-photo');
  const photoUrl=safePhotoUrl(item.photo_url);
  photo.hidden=!photoUrl;
  if (photoUrl) {photo.src=photoUrl;photo.alt=`Photo of ${item.item_type}`;}
  else photo.removeAttribute('src');
  document.querySelector('#claim-item-no-photo').hidden=Boolean(photoUrl);
  for (const id of ['#claim-desk-location','#claim-desk-phone','#claim-desk-hours']) document.querySelector(id).textContent='Loading…';
  claimDialog.showModal();
  try {
    const {desk}=await publicAction('get_desk_info');
    if (claimItem!==item || !claimDialog.open) return;
    document.querySelector('#claim-desk-location').textContent=desk.location;
    document.querySelector('#claim-desk-phone').textContent=desk.phone;
    document.querySelector('#claim-desk-hours').textContent=desk.hours;
    claimStatus.textContent='';claimSubmit.disabled=false;
    document.querySelector('#claim-email').focus();
  } catch (error) {claimStatus.textContent=`Could not load counter information: ${error.message}`;}
}

function addOption(select,value,label) {
  const option=document.createElement('option'); option.value=value; option.textContent=label; select.append(option);
}

function populateOptions() {
  const category=controls.category.value || initialCategory;
  const locationValue=controls.location.value;
  const status=controls.status.value;
  controls.category.length=1;
  controls.location.length=1;
  controls.status.length=1;
  const counts=categoryCounts(reports);
  for (const value of boardOptions(reports,'category')) addOption(controls.category,value,`${value.charAt(0).toUpperCase()+value.slice(1)} (${counts[value]})`);
  for (const value of boardOptions(reports,'location')) addOption(controls.location,value,value);
  for (const value of boardOptions(reports,'status')) addOption(controls.status,value,displayStatus(value));
  controls.category.value=category;
  controls.location.value=locationValue;
  controls.status.value=status;
}

function makeText(tag,content,className='') {
  const node=document.createElement(tag); node.textContent=content; if (className) node.className=className; return node;
}

function safePhotoUrl(value) {
  try { const photo=new URL(value); return photo.origin===new URL(ITEMTRACE_SUPABASE_URL).origin ? photo.href : null; }
  catch { return null; }
}

function makeCard(item) {
  const card=document.createElement('article'); card.className='board-card';
  const media=document.createElement('div'); media.className='board-card-media';
  const photoUrl=safePhotoUrl(item.photo_url);
  if (photoUrl) {
    const image=document.createElement('img');image.src=photoUrl;image.alt=`Photo of ${item.item_type}`;image.loading='lazy';image.referrerPolicy='no-referrer';media.append(image);
  }
  if (!media.children.length) media.append(makeText('span','No photo provided','board-photo-placeholder'));
  const body=document.createElement('div'); body.className='board-card-body';
  const top=document.createElement('div');top.className='board-card-top';
  const type=makeText('span',item.report_type==='found'?'Found':'Lost',`board-type board-type-${item.report_type}`);
  const state=makeText('span',displayStatus(item.status),statusBadgeClass(item.status));
  top.append(type,state);
  const title=makeText('h3',item.item_type);
  const category=makeText('p',item.category==='other' ? 'Other' : item.category,'board-category');
  const tags=document.createElement('div');tags.className='board-tags';
  for (const tag of item.tags||[]) tags.append(makeText('span',`${tag.value} · ${tag.source==='ai'?'AI':'User'}`,'board-tag'));
  const meta=document.createElement('dl');meta.className='board-meta';
  for (const [label,value] of [['Location',displayLocation(item.location,item.location_details)],['Date and time',[item.occurred_on,item.occurred_at].filter(Boolean).join(' · ') || 'Not provided']]) {
    meta.append(makeText('dt',label),makeText('dd',value));
  }
  const footer=document.createElement('div');footer.className='board-card-footer';
  footer.append(makeText('span',displayReportId(item.report_id),'board-id'));
  if (canRequestPublicClaim(item)) {
    const claim=document.createElement('button');claim.type='button';claim.textContent='This is mine →';claim.className='board-claim';
    claim.addEventListener('click',()=>{void openClaim(item);});
    footer.append(claim);
  } else if (item.report_type==='found') footer.append(makeText('span','Claimed','board-claim-state'));
  body.append(top,title,category,tags,meta,footer);card.append(media,body);
  return card;
}

function render() {
  const visible=filterBoardItems(reports,Object.fromEntries(Object.entries(controls).map(([key,node])=>[key,node.value])));
  count.textContent=`${visible.length} item${visible.length===1?'':'s'} shown`;
  const selected=[controls.category.value ? controls.category.selectedOptions[0].textContent : '',controls.location.value,
    controls.reportType.value ? controls.reportType.selectedOptions[0].textContent : '',
    controls.status.value ? displayStatus(controls.status.value) : '',
    controls.query.value.trim() ? `“${controls.query.value.trim()}”` : ''].filter(Boolean);
  activeFilters.hidden=!selected.length;
  activeFilters.textContent=selected.length ? `Showing: ${selected.join(' · ')}` : '';
  filterPanel.querySelector('summary').firstChild.textContent=`Filters and search${selected.length ? ` · ${selected.length} active` : ''} `;
  grid.replaceChildren();
  if (!visible.length) {grid.append(makeText('p','No items match these filters. Try clearing a filter.','board-empty'));return;}
  for (const item of visible) grid.append(makeCard(item));
}

async function loadReports() {
  count.textContent='Loading reports…';errorBox.hidden=true;
  const all=[];let offset=0;
  try {
    do {
      const response=await fetch(`${ITEMTRACE_SUPABASE_URL}/functions/v1/itemtrace-agent`,{
        method:'POST',headers:{apikey:ITEMTRACE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({action:'browse_public_reports',offset}),
      });
      const body=await response.json();
      if (!response.ok || !body.ok) throw new Error(body.reasons?.join('; ') || 'Could not load reports');
      all.push(...body.items);
      if (body.next_offset===offset) throw new Error('Could not finish loading reports');
      offset=body.next_offset;
    } while (offset!==null);
    reports=all;populateOptions();render();
  } catch (error) {
    count.textContent='Reports unavailable';
    errorBox.textContent=error.message;errorBox.hidden=false;
  }
}

for (const node of Object.values(controls)) node.addEventListener(node===controls.query?'input':'change',render);
document.querySelector('#clear-filters').addEventListener('click',()=>{
  initialCategory='';
  for (const node of Object.values(controls)) node.value='';
  controls.sort.value='newest';
  history.replaceState(null,'',location.pathname);
  render();
});
document.querySelector('#refresh-board').addEventListener('click',loadReports);
document.querySelector('#claim-close').addEventListener('click',()=>{claimDialog.close();claimItem=null;});
claimDialog.addEventListener('close',()=>{claimItem=null;});
claimForm.addEventListener('submit',async event=>{
  event.preventDefault();
  if (!claimItem || !claimForm.reportValidity()) return;
  claimSubmit.disabled=true;claimStatus.textContent='Saving your claim request…';
  try {
    const result=await publicAction('request_public_claim',{report_id:claimItem.report_id,email:document.querySelector('#claim-email').value.trim()});
    claimItem.status=result.status;render();claimForm.hidden=true;
    claimStatus.textContent=result.email_status==='sent'
      ? 'Your claim request is saved. A confirmation email was sent.'
      : 'Your claim request is saved. The confirmation email is queued and has not been sent yet.';
  } catch (error) {claimStatus.textContent=`Could not save your claim request: ${error.message}`;claimSubmit.disabled=false;}
});
await loadReports();
