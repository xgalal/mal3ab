/* =====================================================================
   ملعب المحترف — محول Firestore (شغال على مشروع mal3ab-1a409 الحقيقي)
   ---------------------------------------------------------------------
   بيتفعّل لما firebase-config.js يبقى فيه apiKey حقيقي — وهو موجود
   وشغال ومتأكد منه على الموقع الحي.

   الخريطة على Firestore (نفس بنية ملف التصور v2):
   - collection «slots»:      وثيقة لكل ساعة محجوزة فردية
                             { date: "2026-12-12", hour: 17, status: "booked", team: "فريق النجوم" }
   - collection «fixed_teams»: وثيقة لكل ساعة ثابتة أسبوعية
                             { weekday: 6, hour: 18, team: "فريق النجوم" }
   - collection «settings»:   وثيقة واحدة «main»
                             { supervisorPhone, alaaPhone, team }
   - collection «teams»:     وثيقة لكل فرقة (صفحة «أبرز فرق ملعب المحترف»)
                             { name, photo, formation: {def, mid, att},
                               players: [{id, name, nick, num, photo, role, starter, captain}] }
                             الجون دايمًا 1 ومش في التشكيلة.
                             القراءة للكل، والكتابة للمهندس جلال بس (حسابه
                             galal@mal3ab.app — الصلاحيات من الـ UID، مش
                             من رقم سري في المتصفح).

   قواعد الحماية في Firestore Rules (مطبقة على مشروع mal3ab-1a409):
     القراءة مفتوحة للكل (الجدول العام)، والكتابة حسب الـ UID:
     الساعات والثابتة لبلال أو جلال، والإعدادات والفرق لجلال بس.
   ===================================================================== */
import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc,
  onSnapshot, increment
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
/* Cloudinary (v71): استضافة الصور — بدل Firebase Storage اللي محتاج
   ترقية Blaze وبطاقة بنكية. الـ cloudName والـ preset مش أسرار (ظاهرين
   في أي رفع من المتصفح)، فعادي يبقوا في الكود. بيتملوا أول ما حساب
   Cloudinary يتسجّل والـ preset يتعمل. */
var CLOUDINARY_CLOUD = 'lgxuzqx2';
var CLOUDINARY_PRESET = 'mal3ab_unsigned';
var db = null;
var auth = null;
/* حساب المشرف في Firebase Auth: بلال بيدخل باسم المستخدم «بلال» في الواجهة،
   والتطبيق بيحوّلها للإيميل الداخلي ده — الإيميل لوحده مش سر، وكلمة السر
   متخزنة في Firebase بس ومش موجودة في الكود خالص. */
var SUPERVISOR_EMAIL = 'bilal@mal3ab.app';
/* حساب المهندس جلال (v81): بيدخل باسم المستخدم «جلال» في الواجهة،
   والتطبيق بيحوّلها للإيميل الداخلي ده. */
var GALAL_EMAIL = 'galal@mal3ab.app';
/* الصلاحيات بتتحدد من الـ UID بتاع المستخدم الحالي في Firebase Auth
   (auth.currentUser.uid) — مش من اسم المستخدم ولا من sessionStorage.
   الـ UID نفسه مش سر (بيظهر في القواعد وفي الكونسول)، لكنه هو اللي
   بيفرّق بلال (مشرف) عن جلال (مهندس). */
var BILAL_UID = 'c1Tel4CEiEadAMzsl9HpVwocuIo1';
var GALAL_UID = '3MxQyUjafYcLZrp6xggFQMqG0OF2';
var listeners = [];
var cache = null;
/* أجزاء الحالة (ساعات فردية + ثابتة + إعدادات + فرق) — المستمعات اللحظية
   بتحدّث الجزء بتاعها من الـ snapshot نفسه، والحفظ بيحدّثها من الحالة
   المحفوظة، فالكاش دايمًا مبني من أحدث أجزاء معروفة. */
var parts = null;

/* دخول المشرف/المهندس (v81): اسم المستخدم في الواجهة بيتحوّل للإيميل
   الداخلي، وكلمة السر بتتفحص في Firebase Auth — مش في الكود.
   «بلال» → bilal@mal3ab.app (مشرف)، «جلال» → galal@mal3ab.app (مهندس).
   أي اسم تاني بيترفض بـ 'bad username' عشان الواجهة تعرض
   «اسم المستخدم غير صحيح» بدل رسالة كلمة السر. */
export function signInSupervisor(username, password) {
  if (!auth) return Promise.reject(new Error('no auth'));
  var email = null;
  if (username === 'بلال') email = SUPERVISOR_EMAIL;
  else if (username === 'جلال') email = GALAL_EMAIL;
  else return Promise.reject(new Error('bad username'));
  return signInWithEmailAndPassword(auth, email, password);
}
/* الصلاحيات من الـ UID الحالي (v81) — المصدر الوحيد للصلاحيات في
   التطبيق كله (الواجهة والمحول). */
function currentUid(){
  try{ return auth && auth.currentUser ? auth.currentUser.uid : null; }catch(e){ return null; }
}
function isBilal(){ return currentUid() === BILAL_UID; }
function isGalal(){ return currentUid() === GALAL_UID; }
function isStaff(){ return isBilal() || isGalal(); }
export function signOutAdmin() {
  if (!auth) return Promise.resolve();
  return signOut(auth);
}
export function onAdminAuthChange(fn) {
  if (!auth) return function(){};
  return onAuthStateChanged(auth, fn);
}

/* قاعدة البيانات المشتركة: لو التطبيق اتهيّأ قبل كده (من عداد الزوار البدري)،
   نعيد استخدامه بدل ما نهيّأه تاني — initializeApp مرتين بنفس الاسم بيرمي خطأ. */
function getDb(config){
  var app = getApps().length ? getApp() : initializeApp(config);
  if(!db) db = getFirestore(app);
  if(!auth) auth = getAuth(app);
  return db;
}
/* رفع صورة لـ Cloudinary وإرجاع رابطها (v71):
   الصور كانت بتتخزن base64 جوّه وثائق Firestore نفسها، فالوثيقة كانت
   ضخمة (الفرق 469KB منها 455KB صور) وكل تغيير كان بينزّل الصور كلها
   تاني لكل المستخدمين — فظهور الفرق كان بيتأخر قوي.
   دلوقتي الصورة بتترفع لـ Cloudinary (رفع غير موقّع بـ preset، من غير
   أي سر في الكود) والوثيقة بتحفظ الرابط بس (كام كيلو)، فالمزامنة بتبقى
   لحظية فعلًا والصور بتتحمل من CDN وبتتكاش في المتصفح.
   لو الصورة رابط جاهز أو فاضية بترجع زي ما هي.
   (v82) لو الرفع فشل: بيرمي خطأ (مش بيرجّع الـ base64) — عشان
   الـ base64 ما يتحفظش أبدًا في Firestore، والحفظ كله بيقف لحد ما
   الرفع ينجح (الواجهة بتعرض «فشل رفع الصورة، حاول مرة أخرى» + إعادة
   المحاولة).
   (v83) الـ public_id فريد لكل رفع جديد: الـ preset فيه Overwrite: No،
   فإعادة الرفع بنفس الـ public_id كانت بترجّع الصورة القديمة من غير
   خطأ (اتأكد باختبار حي 2026-12-11). uniquePhotoPublicId بيضيف لاحقة
   (وقت + عشوائي) فكل صورة جديدة ليها public_id ورابط جديدين وتظهر
   فورًا من غير ما نغيّر Overwrite. الروابط الجاهزة مش بتتأثر
   (uploadPhoto بيرجعها زي ما هي من غير رفع). */
/* (v83) public_id فريد لكل رفع جديد — شوف التعليق فوق uploadPhoto. */
function uniquePhotoPublicId(path){
  var base = path.replace(/\.jpg$/, '');
  return base + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
async function uploadPhoto(dataUrl, path){
  if(!dataUrl || typeof dataUrl !== 'string') return dataUrl || '';
  if(dataUrl.indexOf('data:') !== 0) return dataUrl; // رابط جاهز
  if(!CLOUDINARY_CLOUD || CLOUDINARY_CLOUD.indexOf('___') === 0) throw new Error('cloudinary-not-configured');
  var fd = new FormData();
  fd.append('file', dataUrl);
  fd.append('upload_preset', CLOUDINARY_PRESET);
  fd.append('public_id', uniquePhotoPublicId(path));
  var res = await fetch('https://api.cloudinary.com/v1_1/' + CLOUDINARY_CLOUD + '/image/upload', {method: 'POST', body: fd});
  var j = await res.json();
  if(j && j.secure_url) return j.secure_url;
  throw new Error('cloudinary-upload-failed');
}
/* (v82) id ثابت لكل عضو في فريق العمل — بدل الاعتماد على ترتيبه (index)
   في القايمة: لو اتحذف عضو، صور باقي الأعضاء ما تتلخبطش. الـ id
   بيتولّد مرة واحدة وبيتحفظ مع العضو في Firestore (في أول حفظ بعد
   v82)، والصور الجديدة بتترفع على public_id = staff/{id}. الصور
   القديمة (روابطها متخزنة أصلًا) بتفضل زي ما هي — الترحيل ما بيمسحش
   ولا بيغيّر أي رابط قديم. */
function ensureStaffIds(state){
  var team = state && state.settings && state.settings.team;
  if(!team) return false;
  var added = false;
  team.forEach(function(m){
    if(m && !m.id){
      m.id = 's' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      added = true;
    }
  });
  return added;
}
/* رفع كل صور base64 اللي في الحالة لـ Cloudinary واستبدالها بروابط (v71):
   بتتنادى أول الحفظ، قبل ما يتحسب الـ diff — فالـ diff والكتابة
   بيتعاملوا مع الروابط بس، والحالة نفسها (والكاش) بيتبدلوا فيها
   الروابط. (v83) كل رفع جديد بياخد public_id فريد (لاحقة وقت +
   عشوائي)، فالصورة الجديدة ليها رابط جديد وتظهر فورًا حتى وOverwrite
   مقفول. الروابط الجاهزة أصلًا (مش base64) ما بتترفعش تاني. */
async function uploadStatePhotos(state){
  /* (v82) ادّي كل عضو id ثابت قبل الرفع — عشان public_id يبقى
     staff/{id} مش staff/{index}. */
  ensureStaffIds(state);
  var jobs = [];
  function up(holder, key, path){
    var v = holder[key];
    if(typeof v === 'string' && v.indexOf('data:') === 0){
      jobs.push(uploadPhoto(v, path).then(function(url){ holder[key] = url; }));
    }
  }
  (state.teams || []).forEach(function(t){
    if(!t.id) return;
    up(t, 'photo', 'teams/' + t.id + '/logo.jpg');
    (t.players || []).forEach(function(pl){
      if(pl.id) up(pl, 'photo', 'teams/' + t.id + '/players/' + pl.id + '.jpg');
    });
  });
  var staff = state.settings && state.settings.team;
  if(staff) staff.forEach(function(m, i){ up(m, 'photo', 'staff/' + (m.id || ('m' + i)) + '.jpg'); });
  if(jobs.length) await Promise.all(jobs);
}


/* منطق العداد المشترك: قراءة العدد، وزيادة مرة واحدة في الجلسة.
   علامة الجلسة بتتحط قبل الكتابة عشان لو اتنده مرتين ورا بعض (البدري + العادي)
   ما يزودش العدد مرتين. لو القواعد لسه ما اتحدثتش أو مفيش نت، بيرجع null. */
async function doCountVisit(d){
  try{
    var ref = doc(d, 'stats', 'visits');
    var snap = await getDoc(ref);
    var count = snap.exists() ? (snap.data().count || 0) : 0;
    var counted = false;
    try{ counted = sessionStorage.getItem('mal3ab_counted') === '1'; }catch(e){}
    if(!counted){
      try{ sessionStorage.setItem('mal3ab_counted', '1'); }catch(e){}
      await setDoc(ref, { count: increment(1) }, { merge: true });
      count = count + 1;
    }
    return count;
  }catch(e){ return null; }
}
export async function countVisit(){
  if(!db) return null;
  return doCountVisit(db);
}
/* عداد بدري: بيشتغل لوحده من غير ما يستنى تحميل الساعات والإعدادات،
   عشان حبة العداد في الهيدر تظهر بسرعة. */
export async function countVisitEarly(config){
  try{
    var d = getDb(config);
    return await doCountVisit(d);
  }catch(e){ return null; }
}
/* متابعة لحظية للعداد: أي زيارة جديدة من أي حد تحدّث الرقم فورًا عند الكل،
   زي ما بيحصل مع الساعات — من غير تحديث للصفحة. */
export function watchVisits(fn){
  if(!db) return function(){};
  return onSnapshot(doc(db, 'stats', 'visits'), function(snap){
    if(snap.exists()) fn(snap.data().count || 0);
  }, function(){});
}

function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }

function toState(slots, fixed, settings, teams) {
  var s = { version: 2, settings: settings, fixedWeekly: fixed, slots: {}, teams: deepCopyTeams(teams) };
  slots.forEach(function (r) { s.slots[r.date + '|' + r.hour] = { status: r.status, team: r.team || '' }; });
  return s;
}
/* نسخة مستقلة من الفرق — لازم تبقى نسخة مش نفس المرجع: لو الحالة
   والمرآة (parts) شاركوا نفس كائنات الفرق، أي تعديل في الواجهة
   (إضافة لاعب، سحب لاعب، تغيير كابتن) كان بيعدّل المرآة نفسها،
   فالمقارنة (diff) كانت بتلاقي مفيش فرق فبتتجاهل الكتابة خالص،
   والفرق واللاعبين كانوا بيفضلوا في ذاكرة المتصفح بس — لا بيتحفظوا
   في Firestore ولا بيتزامنوا ولا بيظهروا في الصفحة العامة.
   الساعات متنسخة أصلًا (كائن جديد لكل ساعة) فمكانتش بتتأثر. */
function deepCopyTeams(teams) {
  return JSON.parse(JSON.stringify(teams || []));
}

export async function initFirebase(config) {
  getDb(config);

  /* تحميل أولي متوازي (v69): القراءات الأربع كانت ورا بعض بالتسلسل —
     الإعدادات (286KB) الأول، وبعدها الساعات، وبعدها الثابتة، وبعدها الفرق
     (469KB) — فظهور الفرق للمستخدمين كان بيستنى مجموع الأربع.
     دلوقتي الأربع بيتحملوا في نفس الوقت، فالفرق بتظهر أول ما بياناتها
     هي توصل، مش بعد ما الكل يخلص. الفرق فشلها متسامح زي قبل كده. */
  var initResults = await Promise.all([
    getDoc(doc(db, 'settings', 'main')),
    getDocs(collection(db, 'slots')),
    getDocs(collection(db, 'fixed_teams')),
    getDocs(collection(db, 'teams')).catch(function(){ return null; })
  ]);
  var settingsSnap = initResults[0];
  var settings = settingsSnap.exists() ? settingsSnap.data() : {
    supervisorPhone: '',
    alaaPhone: '01068874302',
    team: [
      {name: 'علاء الوصيف', role: 'كابتن'},
      {name: 'محمد السعيد (أبو عمار)', role: 'كابتن'},
      {name: 'محمد مسعد', role: 'مهندس'},
      {name: 'بلال رفعت (الكابتانو)', role: 'المشرف العام لملعب المحترف'}
    ]
  };
  var slotsSnap = initResults[1];
  var fixedSnap = initResults[2];
  /* الفرق: لو قواعد teams لسه ما اتنشرتش (أو المجموعة لسه ما اتعملتش)،
     القراءة بتفشل — اعتبر الفرق فاضية وما توقّعش التطبيق. */
  var teamsSnap = initResults[3];
  parts = {
    slots: slotsSnap.docs.map(function (d) { var r = d.data(); r._id = d.id; return r; }),
    fixed: fixedSnap.docs.map(function (d) { var r = d.data(); r._id = d.id; return r; }),
    settings: settings,
    teams: teamsSnap ? teamsSnap.docs.map(function (d) { var r = d.data(); r._id = d.id; r.id = d.id; return r; }) : []
  };
  cache = toState(parts.slots, parts.fixed, parts.settings, parts.teams);
  /* آخر نسخة محفوظة من الإعدادات (كنص) — عشان ما نعيدش كتابة وثيقة
     الإعدادات مع كل حفظ ساعة. الوثيقة دي كبيرة (217KB — صور الفريق)،
     وكتابتها مع كل ساعة كانت بتأخّر وصول التغيير وبتخلي كل الفاتحين
     ينزّلوا الـ 217KB دي تاني مع كل تغيير ساعة. */
  var lastSettingsJSON = JSON.stringify(settings);

  // تحديث لحظي فوري: كل مجموعة ليها مستمع بياخد بياناتها من الـ snapshot
  // نفسه (الـ snapshot فيه كل الوثائق)، من غير ما نرجع نقرأ من السيرفر
  // تاني. والإشعار فوري لكل مجموعة لوحدها — تغيير الساعات ما يستناش
  // وثيقة الإعدادات الكبيرة تنزل، والعكس.
  function rebuildAndNotify() {
    if (!parts) return;
    cache = toState(parts.slots, parts.fixed, parts.settings, parts.teams);
    notify();
  }
  onSnapshot(collection(db, 'slots'), function (snap) {
    parts.slots = snap.docs.map(function (d) { var r = d.data(); r._id = d.id; return r; });
    rebuildAndNotify();
  });
  onSnapshot(collection(db, 'fixed_teams'), function (snap) {
    parts.fixed = snap.docs.map(function (d) { var r = d.data(); r._id = d.id; return r; });
    rebuildAndNotify();
  });
  onSnapshot(doc(db, 'settings', 'main'), function (snap) {
    if (snap.exists()) {
      parts.settings = snap.data();
      // لو دي حالة مؤكدة من السيرفر (مش كتابة محلية لسه ما اتأكدتش)،
      // فهي آخر نسخة محفوظة — وما نعيدش كتابتها تاني.
      if (!snap.metadata.hasPendingWrites) lastSettingsJSON = JSON.stringify(snap.data());
      rebuildAndNotify();
    }
  });
  /* مستمع الفرق: أي تغيير من المهندس جلال (فرقة جديدة، لاعب اتبدّل)
     يوصل للفاتحين فورًا زي الساعات بالظبط. ولو القواعد لسه ما اتنشرتش،
     المستمع بيرجع خطأ — اعتبر الفرق فاضية وما توقّعش التطبيق. */
  onSnapshot(collection(db, 'teams'), function (snap) {
    parts.teams = snap.docs.map(function (d) { var r = d.data(); r._id = d.id; r.id = d.id; return r; });
    rebuildAndNotify();
  }, function () {
    parts.teams = [];
    rebuildAndNotify();
  });

  /* إعادة قراءة احتياطية من السيرفر (v61): المستمع اللحظي لو وقف
     (الموبايل نام، الشبكة اتغيرت) البيانات بتفضل قديمة لحد ما المستخدم
     يعمل Refresh يدوي. refresh() بتقرأ المجموعات الأربع من السيرفر
     وتحدّث مرآة السيرفر parts من بيانات السيرفر بس — زي التحميل الأولي
     بالظبط — وبعدين بتنادي rebuildAndNotify() فالواجهة تتحدث فورًا.
     مهم: parts بتتحدث من السيرفر بس، أبدًا من الحالة المحلية
     (درس v40/v51: لو حدّثنا المرآة من المحلي، الـ diff بيقارن الحالة
     بنفسها وما بيكتبش حاجة). */
  async function refreshFromServer(){
    if(!parts) return;
    try{
      /* متوازي (v69) — زي التحميل الأولي: الأربع قراءات في نفس الوقت
         بدل التسلسل، عشان التحديث الاحتياطي ما يأخّرش ظهور الفرق. */
      var r = await Promise.all([
        getDocs(collection(db, 'slots')),
        getDocs(collection(db, 'fixed_teams')),
        getDoc(doc(db, 'settings', 'main')),
        getDocs(collection(db, 'teams')).catch(function(){ return null; })
      ]);
      var sSnap = r[0];
      var fSnap = r[1];
      var setSnap = r[2];
      var tSnap = r[3];
      parts.slots = sSnap.docs.map(function (d) { var r = d.data(); r._id = d.id; return r; });
      parts.fixed = fSnap.docs.map(function (d) { var r = d.data(); r._id = d.id; return r; });
      if(setSnap.exists()){
        parts.settings = setSnap.data();
        lastSettingsJSON = JSON.stringify(setSnap.data());
      }
      if(tSnap) parts.teams = tSnap.docs.map(function (d) { var r = d.data(); r._id = d.id; r.id = d.id; return r; });
      rebuildAndNotify();
    }catch(e){}
  }

  /* طابور الحفظ: كل حفظ بيستنى اللي قبله يخلص.
     (الإعلان هنا قبل الـ return عشان القيم تتسجّل — اللي بعد return ما بيتنفّذش.) */
  var saveQueue = Promise.resolve();
  /* (v82) حالة الحفظ — الواجهة بتسجّل مستمع عشان تعرض «جارٍ الحفظ…» /
     «تم الحفظ ✓» / «لم يتم حفظ التعديلات» / «ليس لديك صلاحية».
     الطابور نفسه ما بيبلعش الأخطاء: الخطأ بيوصل للواجهة عبر
     الإشعار ده وعبر الـ promise اللي بيرجّعه save()، وفي نفس الوقت
     الطابور بيكمّل (السلسلة الداخلية بتبلع الخطأ عشان الحفظ اللي
     بعده ما يتعطّلش). */
  var saveStatusListeners = [];
  var pendingSaves = 0;
  function notifySaveStatus(st){
    saveStatusListeners.forEach(function(fn){ try{ fn(st); }catch(e){} });
  }
  function sleep(ms){ return new Promise(function(res){ setTimeout(res, ms); }); }
  /* إعادة المحاولة لأخطاء الشبكة بس — permission-denied ما بيتعادش
     (إعادة المحاولة مش هتغيّر النتيجة، والقواعد رافضة الكتابة أصلًا). */
  var SAVE_RETRY_DELAYS = [1000, 3000, 6000];
  function isRetryableSaveError(err){
    if(!err) return false;
    var code = err.code || '';
    var msg = err.message || '';
    if(code === 'permission-denied' || msg.indexOf('permission-denied') !== -1) return false;
    return true;
  }
  function isPermissionDeniedError(err){
    if(!err) return false;
    return (err.code === 'permission-denied') || ((err.message || '').indexOf('permission-denied') !== -1);
  }
  async function saveAllWithRetry(state){
    var lastErr = null;
    for(var attempt = 0; attempt <= SAVE_RETRY_DELAYS.length; attempt++){
      try{
        await saveAll(state);
        return;
      }catch(e){
        lastErr = e;
        if(!isRetryableSaveError(e) || attempt === SAVE_RETRY_DELAYS.length) throw e;
        await sleep(SAVE_RETRY_DELAYS[attempt]);
      }
    }
    throw lastErr;
  }
  return {
    load: function () { return cache; },
    /* الحفظ بالترتيب ورا بعض، مش بالتوازي: لو المشرف حجز ساعة وحجز اللي
       بعدها بسرعة، الحفظ التاني كان بيقرأ السيرفر قبل ما الحفظ الأولاني
       يخلص، فيلاقي الساعة الأولى مش موجودة لسه فيمسحها — فالحجز الأول
       كان بيضيع. دلوقتي كل حفظ بيستنى اللي قبله يخلص تمامًا. */
    save: function (state) {
      cache = state;
      /* مهم: ما نحدّثش parts من الحالة المحلية هنا — parts مرآة لحالة
         السيرفر وبس (بتتحدث من المستمعات اللحظية والتحميل الأولي)،
         والفرق (diff) في الحفظ بيقارن الحالة المطلوبة بـ parts.
         لو حدّثنا parts من الحالة اللي بنحفظها، الفرق هيقارن الحالة
         بنفسها فهيلاقي مفيش تغيير ومش هيكتب حاجة في Firestore أصلًا
         (وده كان عيب v40: الحفظ كان بيظهر ناجح في اللوحة بس ما كانش
         بيوصل للسيرفر ولا للعرض العام). المستمع اللحظي هيحدّث parts
         لوحده أول ما الكتابة توصل (من الكاش المحلي فورًا). */
      pendingSaves++;
      notifySaveStatus({ status: 'saving' });
      var run = saveQueue.then(function () { return saveAllWithRetry(state); });
      saveQueue = run.then(function () {}, function () {});
      /* الـ promise اللي بيرجع: بيتحل لما الحفظ ينجح فعلًا (بعد أي
         إعادة محاولة)، وبيترفض لما يفشل في الآخر — عشان الواجهة
         تعرض النتيجة الحقيقية مش «تم الحفظ» لحظة الضغط. */
      return run.then(function () {
        pendingSaves--;
        if(pendingSaves <= 0){ pendingSaves = 0; notifySaveStatus({ status: 'saved' }); }
      }, function (err) {
        pendingSaves--;
        notifySaveStatus({ status: isPermissionDeniedError(err) ? 'permission' : 'error', error: err });
        throw err;
      });
    },
    onSaveStatus: function (fn) { saveStatusListeners.push(fn); },
    onChange: function (fn) { listeners.push(fn); },
    /* إعادة قراءة احتياطية من السيرفر (v61) — شوف refreshFromServer فوق. */
    refresh: refreshFromServer,
    signInSupervisor: signInSupervisor,
    onAdminAuthChange: onAdminAuthChange,
    signOutAdmin: signOutAdmin,
    countVisit: countVisit,
    /* الصلاحيات من الـ UID الحالي (v81) — الواجهة بتسأل عنها للراوتر
       وإظهار/إخفاء إعدادات المهندس. */
    currentUid: currentUid,
    isBilal: isBilal,
    isGalal: isGalal,
    isStaff: isStaff
  };

  /* حفظ تدريجي (diff) بدل مسح كل حاجة وإعادة كتابتها:
     الطريقة القديمة كانت بتمسح كل وثائق الساعات وبعدين تكتبها تاني
     واحدة واحدة — وبين المسح والكتابة، التحديث اللحظي كان بيقرأ
     المجموعة وهي فاضية، فالموبايل كان بيشوف كل الساعات فاضية لحظة
     وبعدين ترجع — هو ده الدروب اللي كان بيحصل.
     دلوقتي: بنمسح بس اللي اتشال فعلًا، وبنكتب بس اللي اتغير فعلًا،
     فمفيش لحظة فاضية في النص خالص.
     والتلات مجموعات (إعدادات + فردية + ثابتة + فرق) بيتحفظوا بالتوازي —
     مستقلين عن بعض — والكتابات جوه كل مجموعة بالتوازي برده.
     وكمان: الإعدادات بتتكتب بس لو اتغيرت فعلًا (مقارنة كنص) — وثيقتها
     كبيرة (صور الفريق) وما ينفعش تتبعت مع كل تغيير ساعة.
     والفرق (diff) بيتحسب من المرآة المحلية (parts) اللي المستمع اللحظي
     بيحدّثها باستمرار — من غير قراءة getDocs قبل الكتابة — فكتابة
     الساعة بتطلع للسيرفر على طول من غير رحلة قراءة إضافية. */
  async function saveAll(state) {
    /* (v81) فصل الحفظ حسب الصلاحيات — من الـ UID الحالي، مش من الواجهة:
       - جلال (المهندس): بيحفظ كل حاجة (ساعات + ثابتة + إعدادات + فرق).
       - بلال (المشرف): بيحفظ الساعات والساعات الثابتة بس — لا إعدادات
         ولا فرق ولا صورهم، حتى لو الـ state فيه بيانات ليهم. ده خط
         دفاع تاني فوق الراوتر: حتى لو حد وصّل حالة معدّلة للـ save،
         الكتابة الممنوعة مش هتطلع للسيرفر أصلًا.
       - مش مسجّل دخول أو UID غير معروف: الحفظ بيترفض بخطأ صريح
         (الواجهة بتعرضه — المرحلة 3 هتضيف إعادة المحاولة والرسائل). */
    if(!isStaff()) throw new Error('permission-denied');
    var galal = isGalal();
    /* (v71) ارفع أي صور base64 لـ Cloudinary الأول واستبدلها بروابط — عشان
       الـ diff والكتابة يتعاملوا مع الروابط بس مش مع الصور نفسها.
       بلال ما بيعدّلش فرق ولا طاقم، فما بيرفعش صورهم أصلًا. */
    if(galal) await uploadStatePhotos(state);
    var ops = [];
    // الإعدادات (بدمج الحقول — عشان حقل زي بصمة الرقم السري ما يتمسحش
    // لو جهاز تاني كان محمّل نسخة قديمة من الإعدادات وحفظ بعدها).
    // بتتكتب بس لو اتغيرت عن آخر نسخة محفوظة — وبتتكتب لجلال بس.
    if(galal){
      var sj = JSON.stringify(state.settings);
      if (sj !== lastSettingsJSON) {
        ops.push(setDoc(doc(db, 'settings', 'main'), state.settings, { merge: true }).then(function () { lastSettingsJSON = sj; }));
      }
    }
    ops.push(saveSlotsDiff(state));
    ops.push(saveFixedDiff(state));
    if(galal) ops.push(saveTeamsDiff(state));
    await Promise.all(ops);
  }

  async function saveSlotsDiff(state) {
    var existingArr = parts ? parts.slots : (await getDocs(collection(db, 'slots'))).docs.map(function (d) { var r = d.data(); r._id = d.id; return r; });
    var want = state.slots; // { 'date|hour': {status, team} }
    var existingMap = {};
    existingArr.forEach(function (r) { existingMap[r._id || (r.date + '|' + r.hour)] = r; });
    var ops = [];
    Object.keys(existingMap).forEach(function (id) { if (!want[id]) ops.push(deleteDoc(doc(db, 'slots', id))); });
    Object.keys(want).forEach(function (k) {
      var cur = existingMap[k];
      var w = want[k];
      if (!cur || cur.status !== w.status || (cur.team || '') !== (w.team || '')) {
        var p = k.split('|');
        ops.push(setDoc(doc(db, 'slots', k), {
          date: p[0], hour: parseInt(p[1], 10),
          status: w.status, team: w.team || ''
        }));
      }
    });
    await Promise.all(ops);
  }

  async function saveFixedDiff(state) {
    var fExistingArr = parts ? parts.fixed : (await getDocs(collection(db, 'fixed_teams'))).docs.map(function (d) { var r = d.data(); r._id = d.id; return r; });
    var fWant = {};
    state.fixedWeekly.forEach(function (f) { fWant[f.weekday + '-' + f.hour] = f; });
    var fCurMap = {};
    fExistingArr.forEach(function (r) { fCurMap[r._id || (r.weekday + '-' + r.hour)] = r; });
    var fOps = [];
    Object.keys(fCurMap).forEach(function (id) { if (!fWant[id]) fOps.push(deleteDoc(doc(db, 'fixed_teams', id))); });
    Object.keys(fWant).forEach(function (k) {
      var fCur = fCurMap[k];
      var fw = fWant[k];
      if (!fCur || fCur.weekday !== fw.weekday || fCur.hour !== fw.hour || (fCur.team || '') !== (fw.team || '')) {
        fOps.push(setDoc(doc(db, 'fixed_teams', k), {
          weekday: fw.weekday, hour: fw.hour, team: fw.team
        }));
      }
    });
    await Promise.all(fOps);
  }

  /* حفظ الفرق بالفرق (diff) زي الساعات: وثيقة لكل فرقة بمفتاح id الفرقة،
     بيمسح بس اللي اتشال وبكتب بس اللي اتغير (مقارنة كنص) — عشان صور
     اللاعبين ما تتبعتش مع كل حفظ ساعة. */
  async function saveTeamsDiff(state) {
    var tExistingArr = parts ? parts.teams : (await getDocs(collection(db, 'teams'))).docs.map(function (d) { var r = d.data(); r._id = d.id; r.id = d.id; return r; });
    var tWant = {};
    (state.teams || []).forEach(function (t) { tWant[t.id] = teamData(t); });
    var tCurMap = {};
    tExistingArr.forEach(function (r) { tCurMap[r._id] = r; });
    var tOps = [];
    Object.keys(tCurMap).forEach(function (id) { if (!tWant[id]) tOps.push(deleteDoc(doc(db, 'teams', id))); });
    Object.keys(tWant).forEach(function (id) {
      var tCur = tCurMap[id];
      if (!tCur || JSON.stringify(teamData(tCur)) !== JSON.stringify(tWant[id])) {
        /* (v82) merge — مش استبدال كامل: teamData ما بقتش تكتب حقل
           about (اتشال من العرض والكتابة)، لكن القيم القديمة في قاعدة
           البيانات بتفضل زي ما هي (ما بتتمسحش). وباقي الحقول
           (اللاعبين وغيرهم) بتتكتب كاملة فبتتحدث صح. */
        tOps.push(setDoc(doc(db, 'teams', id), tWant[id], { merge: true }));
      }
    });
    await Promise.all(tOps);
  }
  /* بيانات الفرقة اللي بتتخزن في Firestore — من غير _id (مفتاح الوثيقة)،
     وبتشكيلة افتراضية 2-2-1 لو مش محددة، وتقييم 0 لو مش محدد. */
  function teamData(t) {
    return {
      name: t.name || '',
      photo: t.photo || '',
      rating: (typeof t.rating === 'number' ? t.rating : 0),
      formation: t.formation || { def: 2, mid: 2, att: 1 },
      players: (t.players || []).map(function (p) {
        return { id: p.id, name: p.name || '', nick: p.nick || '', num: p.num || '', photo: p.photo || '', pos: p.pos || '', x: (typeof p.x === 'number' ? p.x : null), y: (typeof p.y === 'number' ? p.y : null), role: p.role || 'mid', starter: !!p.starter, captain: !!p.captain, injured: !!p.injured, rating: (typeof p.rating === 'number' ? p.rating : 0), phone: p.phone || '' };
      })
    };
  }
}
