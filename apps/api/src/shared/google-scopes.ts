/** English, then Arabic. */
type Words = readonly [string, string];

/**
 * Every permission we ask Google for, and what it is used for. The home page shows this list as it is, because Google compares
 * it with what its consent page asks: one that is missing here, or one we no longer ask for, fails the review.
 */
export const GOOGLE_SCOPES: readonly { scope: string; name: Words; why: Words }[] = [
  { scope: "gmail.readonly", name: ["Read your Gmail messages", "قراءة رسائل Gmail"], why: ["Shows the conversations of your mailbox in the shared inbox, so your team can read and answer a customer without switching to Gmail. The text is read to show the thread and to let the assistant draft a reply for you.", "تعرض محادثات بريدك في صندوق الوارد المشترك، فيقرأها فريقك ويرد على العميل دون الانتقال إلى Gmail. يُقرأ النص لعرض المحادثة وليكتب المساعد مسودة رد لك."] },
  { scope: "gmail.send", name: ["Send email on your behalf", "إرسال البريد نيابة عنك"], why: ["Sends the replies your team writes, or that you allowed the assistant to send, from your own address.", "ترسل الردود التي يكتبها فريقك، أو التي سمحت للمساعد بإرسالها، من عنوانك أنت."] },
  { scope: "calendar.events.readonly", name: ["See your calendar events", "رؤية مواعيد تقويمك"], why: ["Finds your meetings and the notes that belong to them for the Operations Hub.", "تجد اجتماعاتك والملاحظات الخاصة بها لمركز العمليات."] },
  { scope: "drive.meet.readonly", name: ["See files made by Google Meet", "رؤية الملفات التي ينشئها Google Meet"], why: ["Brings the recording of a meeting, so that its summary and its tasks can be written. No other file of your Drive can be reached.", "تجلب تسجيل الاجتماع لكتابة ملخصه ومهامه. ولا يمكن الوصول إلى أي ملف آخر في Drive."] },
  { scope: "calendar.readonly", name: ["See your calendars", "رؤية تقاويمك"], why: ["Asked only when you connect a calendar to the time planner: it finds the calendar you plan with and the hours that are taken.", "تُطلب فقط عند ربط تقويم بمخطط الوقت: تجد التقويم الذي تخطط به والساعات المشغولة."] },
  { scope: "calendar.events", name: ["Change events in your calendar", "تعديل المواعيد في تقويمك"], why: ["Asked only when you connect a calendar to the time planner: an appointment you make, move or delete there is changed in your calendar too.", "تُطلب فقط عند ربط تقويم بمخطط الوقت: الموعد الذي تنشئه أو تنقله أو تحذفه هناك يتغير في تقويمك أيضًا."] },
  { scope: "youtube.upload", name: ["Upload videos to your YouTube channel", "رفع الفيديو إلى قناتك على YouTube"], why: ["Publishes the videos you write or schedule in the content calendar.", "تنشر مقاطع الفيديو التي تكتبها أو تجدولها في تقويم المحتوى."] },
  { scope: "youtube.readonly", name: ["See your YouTube channel", "رؤية قناتك على YouTube"], why: ["Shows the name and picture of the channel and the numbers of its videos.", "تعرض اسم القناة وصورتها وأرقام مقاطعها."] },
  { scope: "yt-analytics.readonly", name: ["See your YouTube reports", "رؤية تقارير YouTube"], why: ["Shows views, watch time and followers in your analytics.", "تعرض المشاهدات ووقت المشاهدة والمتابعين في تحليلاتك."] },
  { scope: "adwords", name: ["Manage your Google Ads campaigns", "إدارة حملاتك في Google Ads"], why: ["Shows your campaigns with their results, and creates, starts or stops the ones you tell it to.", "تعرض حملاتك ونتائجها، وتنشئ أو تشغّل أو توقف ما تطلبه منها."] },
];
