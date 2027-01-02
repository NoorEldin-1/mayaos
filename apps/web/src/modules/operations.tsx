'use client';

import axios from 'axios';
import { Activity, CheckCircle2, Send, Server, Workflow } from 'lucide-react';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Form, Loading, Option, Row, Section, useApi, useRun, useWords } from './kit';
import Meetings from './meetings';
import { Analytics, Approvals, HubSettings, HubToday, useHub } from './hub';
import { Goals, Health, Waiting, Week } from './pulse';
import { ENTITIES, useSettings } from './shared';

const ACTIONS: readonly Option[] = [
    ['reputation.calculate_score', ['Worked out the score of', 'حسب درجة']], ['reputation.detect_crises', ['Looked for a crisis in', 'فحص الأزمات في']], ['reputation.generate_recommendations', ['Asked for recommendations in', 'طلب توصيات في']], ['reputation.generate_response', ['Had the AI write a reply in', 'كتب بالذكاء الاصطناعي ردًا في']],
    ['reputation.update_alert', ['Decided on an alert of', 'قرر في تنبيه من']], ['reputation.add_source', ['Followed a place in', 'تابع مكانًا في']], ['reputation.remove_source', ['Stopped following a place in', 'ألغى متابعة مكان في']], ['reputation.add_competitor', ['Set a competitor in', 'عدّل منافسًا في']], ['reputation.remove_competitor', ['Removed a competitor from', 'أزال منافسًا من']], ['reputation.competitor_auto_discovery', ['Had the AI suggest competitors in', 'طلب من الذكاء الاصطناعي اقتراح منافسين في']],
    ['reputation.detect_semantic_drift', ['Compared the promise and the reality in', 'قارن الوعد بالواقع في']], ['reputation.trigger_recovery', ['Asked for a recovery offer in', 'طلب عرض استعادة في']], ['reputation.hunt_competitor_vulnerability', ['Looked for unhappy customers of competitors in', 'بحث عن عملاء غاضبين من المنافسين في']],
    ['reputation.analyze_feature_gap', ['Looked for missing features in', 'بحث عن المزايا الناقصة في']], ['reputation.monitor_pricing', ['Read the prices of competitors in', 'قرأ أسعار المنافسين في']], ['reputation.predict_strike', ['Foresaw campaigns of competitors in', 'توقع حملات المنافسين في']],
    ['reputation.execute_action', ['Carried out an approved step in', 'نفذ خطوة موافقًا عليها في']], ['reputation.track_outcome', ['Noted an outcome in', 'سجل نتيجة في']], ['reputation.update_learning', ['Updated what was learned in', 'حدّث ما تم تعلمه في']],
    ['reputation.rim_on', ['Switched on the hourly search in', 'شغّل البحث كل ساعة في']], ['reputation.rim_off', ['Switched off the hourly search in', 'أوقف البحث كل ساعة في']],
    ['call-center.ingest_call', ['Added a call in', 'أضاف مكالمة في']], ['call-center.analyze_call', ['Had the AI read a call in', 'طلب من الذكاء الاصطناعي قراءة مكالمة في']], ['call-center.save_agent_config', ['Changed the phone assistant in', 'عدّل مساعد الهاتف في']], ['call-center.connect_provider', ['Connected Twilio in', 'ربط تويليو في']],
    ['google-scoring.setup_profile', ['Changed the business details in', 'عدّل بيانات النشاط في']], ['google-scoring.update_gbp_checklist', ['Ticked the Google profile in', 'حدّث قائمة ملف جوجل في']], ['google-scoring.calculate_score', ['Counted the score in', 'حسب الدرجة في']],
    ['google-scoring.run_audit', ['Checked for gaps in', 'فحص النواقص في']], ['google-scoring.generate_tasks', ['Had the AI suggest tasks in', 'طلب من الذكاء الاصطناعي اقتراح مهام في']], ['google-scoring.update_task', ['Moved a suggested task in', 'غيّر حالة مهمة مقترحة في']],
    ['reputation.sync_sources', ['Read the followed places in', 'قرأ الأماكن المتابعة في']],
    ['ask_assistant', ['Asked the AI about the numbers in', 'سأل الذكاء الاصطناعي عن أرقام']], ['generate_report', ['Had the AI write a report in', 'كتب بالذكاء الاصطناعي تقريرًا في']],
    ['remember_fact', ['Had the agent remember something in', 'جعل الوكيل يتذكر معلومة في']], ['forget_fact', ['Had the agent forget something in', 'جعل الوكيل ينسى معلومة في']], ['schedule_meeting', ['Scheduled a meeting in', 'حدد موعد اجتماع في']],
    ['create_ticket', ['Opened the ticket', 'فتح التذكرة']], ['create_ticket_direct', ['Had the AI read a message and opened the ticket', 'فتح بالذكاء الاصطناعي التذكرة']], ['update_ticket', ['Changed the ticket', 'عدّل التذكرة']], ['delete_ticket', ['Deleted the ticket', 'حذف التذكرة']], ['send_reply', ['Replied on the ticket', 'رد على التذكرة']],
    ['process_follow_up', ['Recorded what the customer said on the ticket', 'سجّل كلام العميل في التذكرة']], ['process_message', ['Handled a message of a customer', 'عالج رسالة عميل']], ['resolve_session', ['Solved the ticket', 'حل التذكرة']], ['csat_followup', ['Followed up on a rating', 'تابع تقييم عميل']],
    ['summarize_for_handoff', ['Handed over the ticket', 'سلّم التذكرة']], ['capture_knowledge_gap', ['Noted a question without an answer', 'سجّل سؤالًا بلا إجابة']], ['support.save_settings', ['Changed the settings of support', 'عدّل إعدادات الدعم']], ['save_sla_policy', ['Changed the promised times of support', 'عدّل مواعيد الدعم']],
    ['add_employee', ['Added the employee', 'أضاف الموظف']], ['update_employee', ['Changed the employee', 'عدّل الموظف']], ['delete_employee', ['Deleted the employee', 'حذف الموظف']], ['bulk_add_employees', ['Added several employees', 'أضاف عدة موظفين']],
    ['access_given', ['Gave a login to the', 'أعطى حساب دخول إلى']], ['access_taken', ['Took away the login of the', 'سحب حساب دخول']], ['request_leave', ['Asked for leave for', 'طلب إجازة لـ']],
    ['generate_content', ['Wrote a post with the AI in', 'كتب منشورًا بالذكاء الاصطناعي في']], ['generate_image', ['Asked for a picture in', 'طلب صورة في']], ['generate_carousel', ['Asked for a carousel in', 'طلب منشورًا متعدد الصور في']], ['generate_batch', ['Asked for a batch of posts in', 'طلب دفعة منشورات في']],
    ['save_branding', ['Changed the branding in', 'عدّل الهوية في']], ['create_post', ['Wrote a post in', 'كتب منشورًا في']], ['update_post', ['Changed a post in', 'عدّل منشورًا في']], ['delete_post', ['Deleted a post in', 'حذف منشورًا في']], ['schedule_post', ['Scheduled a post in', 'جدول منشورًا في']], ['publish_post', ['Published a post in', 'نشر منشورًا في']],
    ['build_campaign', ['Made an ad campaign in', 'أنشأ حملة إعلانية في']], ['generate_campaign_ads', ['Wrote ads with the AI in', 'كتب إعلانات بالذكاء الاصطناعي في']], ['publish_campaign', ['Launched an ad campaign in', 'أطلق حملة إعلانية في']], ['pause_campaign', ['Paused an ad campaign in', 'أوقف حملة إعلانية في']],
    ['delete_campaign', ['Took away an ad campaign in', 'أزال حملة إعلانية من']], ['boost_post', ['Boosted a post in', 'روّج منشورًا في']], ['activate_ad', ['Turned on an ad in', 'شغّل إعلانًا في']], ['pause_ad', ['Paused an ad in', 'أوقف إعلانًا في']], ['update_ad', ['Changed an ad in', 'عدّل إعلانًا في']],
    ['sync_insights', ['Read the numbers of posts in', 'قرأ أرقام منشورات في']], ['get_stats', ['Read the numbers of posts in', 'قرأ أرقام منشورات في']], ['reply_comment', ['Answered a comment in', 'رد على تعليق في']], ['comment_on_post', ['Wrote a comment in', 'كتب تعليقًا في']], ['edit_page_post', ['Changed a live post in', 'عدّل منشورًا حيًا في']],
    ['delete_page_post', ['Deleted a live post in', 'حذف منشورًا حيًا في']], ['like_comment', ['Liked a comment in', 'أُعجب بتعليق في']], ['hide_comment', ['Hid or showed a comment in', 'أخفى أو أظهر تعليقًا في']], ['delete_comment', ['Deleted a comment in', 'حذف تعليقًا في']], ['suggest_reply', ['Asked for an answer to a comment in', 'طلب ردًا على تعليق في']],
    ['create_flow', ['Drew the', 'رسم']], ['update_flow', ['Changed the', 'عدّل']], ['toggle_flow', ['Turned on or off the', 'شغّل أو أوقف']], ['delete_flow', ['Deleted the', 'حذف']], ['run_flow', ['Ran the', 'شغّل']], ['replay_run', ['Repeated a run of the', 'أعاد تشغيل']],
    ['create_rule', ['Added a rule to the', 'أضاف قاعدة إلى']], ['update_rule', ['Changed a rule of the', 'عدّل قاعدة في']], ['toggle_rule', ['Turned on or off a rule of the', 'شغّل أو أوقف قاعدة في']], ['delete_rule', ['Deleted a rule of the', 'حذف قاعدة من']], ['seed_default_rules', ['Added the usual rules to the', 'أضاف القواعد المعتادة إلى']], ['execute_automation', ['Ran a rule of the', 'شغّل قاعدة من']],
    ['airtable_create', ['Added a record in Airtable from', 'أضاف سجلًا في Airtable من']], ['notion_create_page', ['Made a page in Notion from', 'أنشأ صفحة في Notion من']], ['hubspot_upsert_contact', ['Saved a contact in HubSpot from', 'حفظ جهة اتصال في HubSpot من']], ['pipedrive_create_person', ['Added a person in Pipedrive from', 'أضاف شخصًا في Pipedrive من']],
    ['stripe_create_customer', ['Added a customer in Stripe from', 'أضاف عميلًا في Stripe من']], ['mailchimp_upsert_member', ['Saved a subscriber in Mailchimp from', 'حفظ مشتركًا في Mailchimp من']], ['github_create_issue', ['Opened an issue in GitHub from', 'فتح مشكلة في GitHub من']], ['trello_create_card', ['Made a card in Trello from', 'أنشأ بطاقة في Trello من']],
    ['asana_create_task', ['Made a task in Asana from', 'أنشأ مهمة في Asana من']], ['http_request', ['Called another system from', 'اتصل بنظام آخر من']], ['upsert_record', ['Saved a record in Zoho from', 'حفظ سجلًا في Zoho من']], ['connected_request', ['Called a connected app from', 'اتصل بتطبيق مربوط من']], ['chat_webhook', ['Posted in a team chat from', 'نشر في دردشة الفريق من']],
    ['create_document', ['Wrote the document', 'كتب المستند']], ['analyze_contract', ['Had the AI review the contract', 'راجع بالذكاء الاصطناعي العقد']],
    ['marketing.send_email', ['Emailed customers from', 'راسل العملاء من']],
    ['delete_ad', ['Deleted an ad in', 'حذف إعلانًا في']], ['update_ad_set', ['Changed the budget or dates of ads in', 'عدّل ميزانية أو مواعيد إعلانات في']], ['sync_meta', ['Read the campaigns of Meta in', 'جلب حملات Meta في']], ['set_ad_account', ['Chose an ad account in', 'اختار حسابًا إعلانيًا في']],
    ['generate_plan', ['Laid out a content plan in', 'وضع خطة محتوى في']], ['generate_content_plan', ['Asked for a content plan in', 'طلب خطة محتوى في']], ['generate_plan_content', ['Asked for the posts of a plan in', 'طلب منشورات خطة في']], ['delete_plan', ['Deleted a content plan in', 'حذف خطة محتوى في']], ['schedule_plan', ['Scheduled a content plan in', 'جدول خطة محتوى في']],
    ['connect_calendar', ['Connected the calendar', 'ربط التقويم']], ['disconnect_calendar', ['Disconnected the calendar', 'فصل التقويم']], ['create_event', ['Added the event', 'أضاف الموعد']], ['update_event', ['Changed the event', 'عدّل الموعد']], ['delete_event', ['Deleted the event', 'حذف الموعد']],
    ['suggest_time_blocks', ['Planned a week', 'خطط أسبوعًا']], ['apply_reschedule_proposal', ['Accepted a change of the calendar', 'قبل تعديلًا في التقويم']], ['reject_reschedule_proposal', ['Refused a change of the calendar', 'رفض تعديلًا في التقويم']], ['auto_reschedule', ['Looked over the week in the calendar', 'راجع مواعيد الأسبوع']], ['generate_time_report', ['Wrote the weekly time report', 'أعد تقرير الوقت الأسبوعي']], ['log_time', ['Wrote down hours', 'سجّل ساعات']],
    ['add_hr_task', ['Gave the task', 'أسند المهمة']], ['create_task', ['Added the task', 'أضاف المهمة']], ['update_hr_task', ['Changed the task', 'عدّل المهمة']], ['update_task_assignment', ['Gave to somebody the task', 'أعاد إسناد المهمة']], ['delete_hr_task', ['Deleted the task', 'حذف المهمة']], ['send_task_email', ['Emailed somebody about a task', 'أرسل بريدًا بشأن مهمة']],
    ['create_referral', ['Added the company', 'أضاف الشركة']], ['update_referral', ['Changed the company', 'عدّل الشركة']], ['delete_referral', ['Deleted the company', 'حذف الشركة']],
    ['published', ['Published the', 'نشر']], ['unpublished', ['Took offline the', 'أوقف نشر']], ['verified', ['Proved the', 'أثبت']], ['bound', ['Pointed to our server the', 'وجّه إلى خادمنا']], ['restored', ['Brought back the old DNS of the', 'استرجع DNS السابق لـ']],
    ['created', ['Added', 'إضافة']], ['updated', ['Changed', 'تعديل']], ['deleted', ['Deleted', 'حذف']], ['stock_moved', ['Moved stock of', 'حركة مخزون']], ['order_confirm', ['Confirmed', 'تأكيد']], ['order.create', ['Placed the order', 'سجّل الطلب']], ['order.update', ['Changed the order', 'عدّل الطلب']], ['order.setLines', ['Changed the items of', 'عدّل بنود']], ['order.cancel', ['Cancelled the order', 'ألغى الطلب']], ['order.setPayment', ['Recorded a payment on', 'سجّل دفعة على']], ['order.createInvoice', ['Invoiced the order', 'أنشأ فاتورة للطلب']], ['order.advance', ['Moved on the order', 'نقل الطلب للمرحلة التالية']], ['order.setParcels', ['Made labels for', 'أنشأ ملصقات']], ['procedure.claim', ['Took the order', 'استلم الطلب']], ['procedure.release', ['Gave back the order', 'ترك الطلب']], ['procedure.scan', ['Scanned a parcel of', 'مسح طردًا من']], ['procedure.assign', ['Planned a job of', 'حدد عملًا في']], ['procedure.advanceJob', ['Moved on a job of', 'نقل عملًا في']], ['procedure.setGrants', ['Changed who works at each stage', 'غيّر من يعمل في كل مرحلة']], ['order_fulfill', ['Delivered', 'تسليم']], ['order_cancel', ['Cancelled', 'إلغاء']],
    ['invoice_sent', ['Sent', 'إرسال']], ['invoice_paid', ['Marked as paid', 'تسجيل دفع']], ['invoice_void', ['Voided', 'إلغاء']], ['bank_matched', ['Matched', 'مطابقة']], ['leave_approved', ['Approved', 'اعتماد']], ['leave_rejected', ['Rejected', 'رفض']], ['payroll_posted', ['Added salaries to', 'تسجيل رواتب في']],
    ['seat_paused', ['Paused the seat of', 'أوقف مقعد']], ['seat_resumed', ['Resumed the seat of', 'شغّل مقعد']], ['seat_reclaimed', ['Took back the seat of', 'استرد مقعد']],
    ['noted', ['Wrote a note in', 'ملاحظة في']], ['replied', ['Replied to', 'رد على']], ['turned_on', ['Turned on', 'تشغيل']], ['turned_off', ['Turned off', 'إيقاف']], ['merged', ['Merged duplicates into', 'دمج المكررين في']], ['document_sent', ['Sent to be signed', 'إرسال للتوقيع']], ['document_signed', ['A customer signed', 'العميل وقّع']], ['quote_sent', ['Sent', 'إرسال']], ['quote_accepted', ['A customer accepted', 'العميل قبل']], ['quote_declined', ['A customer declined', 'العميل رفض']],
    ['payment_added', ['Added a payment to', 'دفعة على']], ['payment_removed', ['Removed a payment from', 'حذف دفعة من']], ['purchase_ordered', ['Ordered', 'طلب']], ['purchase_received', ['Received', 'استلام']], ['purchase_closed', ['Closed', 'إغلاق']], ['stock_counted', ['Counted', 'جرد']],
    ['create_item', ['Added an item to the', 'أضاف صنفًا في']], ['receive', ['Received stock in the', 'استلم بضاعة في']], ['ship', ['Sent stock out of the', 'صرف بضاعة من']], ['inventory_upsert', ['Saved an item in the', 'حفظ صنفًا في']], ['inventory_update', ['Changed an item in the', 'عدّل صنفًا في']], ['bulk_import', ['Imported items into the', 'استورد أصنافًا إلى']], ['stock_transfer', ['Moved an item in the', 'نقل صنفًا في']], ['warehouse_upsert', ['Saved a place in the', 'حفظ مستودعًا في']], ['zone_upsert', ['Saved a zone in the', 'حفظ منطقة في']], ['bin_upsert', ['Saved a bin in the', 'حفظ رفًا في']], ['shipment_upsert', ['Saved a shipment of the', 'حفظ شحنة في']], ['shipment_status', ['Moved on a shipment of the', 'نقل شحنة في']], ['purchase_order_action', ['Decided on a purchase of the', 'اتخذ قرار شراء في']], ['autopilot_settings_update', ['Changed the autopilot of the', 'غيّر الطيار الآلي في']], ['calculate_velocity', ['Updated the selling speed in the', 'حدّث سرعة البيع في']], ['expiry_scan', ['Checked expiry in the', 'فحص الصلاحية في']], ['notify_channels', ['Sent an alert about the', 'أرسل تنبيهًا عن']], ['automation_engine', ['Ran the autopilot of the', 'شغّل الطيار الآلي في']], ['smart_bin_assign', ['Found bins in the', 'اختار أرففًا في']], ['ai_auto_manage', ['Asked the AI to check the', 'طلب فحصًا ذكيًا في']], ['daily_briefing', ['Asked for a report on the', 'طلب تقريرًا عن']], ['warehouse_notified', ['Alert from the', 'تنبيه من']], ['warehouse_briefing', ['Daily report of the', 'التقرير اليومي عن']],
    ['product.create', ['Added the product', 'أضاف المنتج']], ['product.update', ['Changed the product', 'عدّل المنتج']], ['product.delete', ['Deleted the product', 'حذف المنتج']], ['product.restore', ['Brought back the product', 'استرجع المنتج']], ['product.setStatus', ['Changed the status of', 'غيّر حالة']], ['product.deleteAll', ['Deleted all products', 'حذف كل المنتجات']], ['product.adjustStock', ['Changed the stock of', 'عدّل مخزون']], ['product.move', ['Moved', 'نقل']], ['service.create', ['Added the service', 'أضاف الخدمة']], ['service.update', ['Changed the service', 'عدّل الخدمة']], ['service.delete', ['Deleted the service', 'حذف الخدمة']], ['service.setStatus', ['Changed the status of', 'غيّر حالة']], ['variant.setAxes', ['Changed the options of', 'غيّر خواص']], ['variant.generate', ['Made variations of', 'أنشأ أشكال']], ['variant.create', ['Added a variation', 'أضاف شكلًا']], ['variant.update', ['Changed the variation', 'عدّل الشكل']], ['variant.bulkUpdate', ['Changed variations of', 'عدّل أشكال']], ['variant.delete', ['Deleted the variation', 'حذف الشكل']], ['variant.adjustStock', ['Changed the stock of', 'عدّل مخزون']], ['variant.move', ['Moved', 'نقل']], ['fields.create', ['Added the field', 'أضاف الحقل']], ['fields.update', ['Changed the field', 'عدّل الحقل']], ['fields.delete', ['Removed the field', 'أزال الحقل']], ['fields.restore', ['Restored the field', 'استرجع الحقل']], ['fields.reorder', ['Reordered the fields', 'رتّب الحقول']], ['category.create', ['Added the category', 'أضاف التصنيف']], ['category.update', ['Renamed the category', 'أعاد تسمية التصنيف']], ['category.move', ['Moved the category', 'نقل التصنيف']], ['category.reorder', ['Reordered the categories', 'رتّب التصنيفات']], ['category.delete', ['Deleted the category', 'حذف التصنيف']], ['tag.create', ['Added the tag', 'أضاف الوسم']], ['tag.rename', ['Renamed the tag', 'أعاد تسمية الوسم']], ['tag.merge', ['Merged tags into', 'دمج الوسوم في']], ['tag.delete', ['Deleted the tag', 'حذف الوسم']], ['addition.create', ['Added the add-on', 'أضاف الإضافة']], ['addition.update', ['Changed the add-on', 'عدّل الإضافة']], ['addition.setStatus', ['Changed the status of', 'غيّر حالة']], ['addition.delete', ['Deleted the add-on', 'حذف الإضافة']], ['addition.restore', ['Restored the add-on', 'استرجع الإضافة']], ['addition.merge', ['Merged add-ons into', 'دمج الإضافات في']], ['addition.setForItem', ['Changed the add-ons of a product', 'غيّر إضافات منتج']], ['invoicing.update', ['Changed when orders make invoices', 'غيّر موعد فواتير الطلبات']], ['warehouse.create', ['Added the warehouse', 'أضاف المستودع']], ['warehouse.update', ['Changed the warehouse', 'عدّل المستودع']], ['warehouse.delete', ['Deleted the warehouse', 'حذف المستودع']],
    ['intake_meeting', ['Took the tasks out of a meeting', 'استخرج مهام اجتماع']], ['meeting_action', ['Asked the AI about a meeting', 'سأل الذكاء الاصطناعي عن اجتماع']],
    ['decide', ['Decided about a suggestion of the AI', 'اتخذ قرارًا في اقتراح للذكاء الاصطناعي']], ['revert_decision', ['Took back a decision', 'تراجع عن قرار']], ['retry_action', ['Tried a failed step again', 'أعاد محاولة خطوة فاشلة']], ['save_settings', ['Changed the settings of the hub', 'عدّل إعدادات المركز']], ['analyze_chunk', ['Had a conversation read', 'طلب قراءة محادثة']], ['backfill_tags', ['Had conversations tagged', 'طلب تصنيف محادثات']],
    ['create_conversation', ['Started a conversation', 'بدأ محادثة']], ['send_message', ['Wrote to a customer', 'كتب إلى عميل']], ['send_email', ['Emailed a customer', 'أرسل بريدًا إلى عميل']], ['send_whatsapp', ['Wrote on WhatsApp', 'كتب على واتساب']], ['send_channel', ['Wrote to a customer', 'كتب إلى عميل']], ['draft_reply', ['Had a reply drafted', 'طلب مسودة رد']], ['close_conversation', ['Closed a conversation', 'أغلق محادثة']], ['reopen_conversation', ['Opened a conversation again', 'أعاد فتح محادثة']], ['toggle_conversation_ai', ['Switched the AI in a conversation', 'غيّر عمل الذكاء الاصطناعي في محادثة']], ['set_ai_autoreply', ['Switched the AI agent', 'غيّر عمل وكيل الذكاء الاصطناعي']], ['reset_omni_conversations', ['Cleared the inbox', 'أفرغ صندوق الوارد']],
];

/** Who did what, and when. */
export function ActivityLine({ a }: { a: Row }) {
    const { tr, say, label, moment } = useWords();
    return <li><p dir="auto" className="[overflow-wrap:anywhere]">{label(ACTIONS, ACTIONS.some(([v]) => v === `${a.entity}.${a.action}`) ? `${a.entity}.${a.action}` : a.action)} {ENTITIES[a.entity] ? say(ENTITIES[a.entity]) : a.entity}{a.label && <b> {a.label}</b>}</p><p className="text-xs text-carbon-500">{a.user_name ?? tr('Automatic', 'تلقائي')} · {moment(a.created_at)}</p></li>;
}

function Today({ hub, go }: { hub: Row | null; go: (tab: string) => void }) {
    const { tr } = useWords();
    const { data, error, reload } = useApi<Row>('/api/operations');
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-5">
            <HubToday data={hub} go={go} />
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent={data.worker_online ? 'neutral' : 'error'} icon={Server} label={tr('Background service', 'خدمة الخلفية')} value={<span className="text-2xl">{data.worker_online ? tr('Running', 'تعمل') : tr('Stopped', 'متوقفة')}</span>} hint={tr('Publishes posts and runs automations', 'تنشر المنشورات وتشغّل الأتمتة')} />
                <KpiCard accent="neutral" icon={Workflow} label={tr('Active automations', 'أتمتة مفعّلة')} value={data.automations_active} href="/smart-automations" />
                <KpiCard accent="neutral" icon={CheckCircle2} label={tr('Runs this week', 'عمليات هذا الأسبوع')} value={data.runs_week.done ?? 0} hint={data.runs_week.failed ? tr(`${data.runs_week.failed} failed`, `${data.runs_week.failed} فشلت`) : undefined} />
                <KpiCard accent="neutral" icon={Send} label={tr('Posts in the queue', 'منشورات مجدولة')} value={data.posts_queued} href="/calendar" />
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Needs attention', 'يحتاج انتباهك')} bodyClassName="p-2">
                    {!data.attention.length ? <p className="flex items-center gap-2 p-3 text-body-sm text-carbon-600"><CheckCircle2 size={18} className="text-success" />{tr('Nothing is waiting for you.', 'لا يوجد ما ينتظرك.')}</p> : (
                        <ul>
                            {data.attention.map((a: Row) => <Waiting key={a.key} item={a} />)}
                        </ul>
                    )}
                </Panel>
                <Panel title={tr('What happened', 'آخر ما حدث')} action={<Activity size={18} className="shrink-0 text-carbon-400" />}>
                    {!data.activity.length ? <p className="text-body-sm text-carbon-500">{tr('Work in the business sections is recorded here.', 'يُسجَّل هنا العمل في أقسام النشاط.')}</p> : (
                        <ol className="max-h-[480px] space-y-3 overflow-y-auto text-body-sm">
                            {data.activity.map((a: Row) => <ActivityLine key={a.id} a={a} />)}
                        </ol>
                    )}
                </Panel>
            </div>
            <Health rows={data.health} />
        </div>
    );
}

function Settings() {
    const { tr } = useWords();
    const { settings, reload } = useSettings();
    const { notice } = useRun();
    if (!settings) return <Loading />;
    const zones = Intl.supportedValuesOf('timeZone');
    const list = (zones.includes(settings.timezone) ? zones : [settings.timezone, ...zones]).map((z: string) => [z, [z, z]] as const);
    return (
        <Panel className="max-w-2xl" title={tr('Business details', 'بيانات النشاط')} sub={tr('Used by invoices, reminders, automations, calls and everything the AI writes for you.', 'تستخدمها الفواتير والتذكيرات والأتمتة والمكالمات وكل ما يكتبه الذكاء الاصطناعي لك.')}>
            <Form
                keepEmpty initial={settings}
                fields={[
                    { name: 'about', label: ['About the business', 'عن النشاط'], type: 'textarea', rows: 5, hint: ['What you sell, to whom, where, opening hours, delivery.', 'ماذا تبيع ولمن وأين، والمواعيد والتوصيل.'] },
                    { name: 'currency', label: ['Currency', 'العملة'], required: true, half: true, hint: ['Three letters: USD, EGP, AED, SAR.', 'ثلاثة أحرف: USD أو EGP أو AED أو SAR.'] },
                    { name: 'tax_rate', label: ['Tax %', 'الضريبة %'], type: 'number', required: true, half: true },
                    { name: 'country', label: ['Country', 'الدولة'], half: true },
                    { name: 'timezone', label: ['Time zone', 'المنطقة الزمنية'], type: 'select', options: list, half: true },
                    { name: 'language', label: ['Main language of your customers', 'اللغة الأساسية لعملائك'], type: 'select', options: [['', ['Not chosen', 'غير محددة']], ['ar', ['Arabic', 'العربية']], ['en', ['English', 'الإنجليزية']]], half: true },
                    { name: 'digest_enabled', label: ['Send the admins the numbers of the week every Monday', 'إرسال أرقام الأسبوع إلى المديرين كل اثنين'], type: 'switch' },
                ]}
                save={(body) => axios.put('/api/business-settings', { ...body, currency: String(body.currency).trim().toUpperCase() })}
                onDone={() => { notice(tr('Saved.', 'تم الحفظ.')); reload(); }}
            />
        </Panel>
    );
}

export default function Operations() {
    const hub = useHub();
    return (
        <Section module="operations-hub" wide={['approvals']} tabs={[{ key: 'today', label: ['Today', 'اليوم'] }, { key: 'approvals', label: ['Approvals', 'الموافقات'], count: hub.data?.stats.in_queue || undefined }, { key: 'meetings', label: ['Meetings', 'الاجتماعات'] }, { key: 'goals', label: ['Goals', 'الأهداف'] }, { key: 'week', label: ['Week', 'الأسبوع'] }, { key: 'numbers', label: ['Numbers', 'الأرقام'] }, { key: 'hub', label: ['AI hub', 'إعدادات المركز'], admin: true }, { key: 'settings', label: ['Business details', 'بيانات النشاط'], admin: true }]}>
            {(tab, go) => (tab === 'settings' ? <Settings /> : tab === 'approvals' ? <Approvals {...hub} /> : tab === 'numbers' ? <Analytics data={hub.data} /> : tab === 'hub' ? <HubSettings {...hub} /> : tab === 'meetings' ? <Meetings /> : tab === 'goals' ? <Goals /> : tab === 'week' ? <Week /> : <Today hub={hub.data} go={go} />)}
        </Section>
    );
}
