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
                             { supervisorPhone, team }

   قواعد الحماية في Firestore Rules (مطبقة على مشروع mal3ab-1a409):
     القراءة مفتوحة للكل (الجدول العام)، والكتابة للمشرف اللي داخل
     بحساب Firebase Auth بس — مفيش كلمة سر في الكود خالص.
   ===================================================================== */
import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc,
  onSnapshot, increment
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
var db = null;
var auth = null;
/* حساب المشرف في Firebase Auth: بلال بيدخل باسم المستخدم «بلال» في الواجهة،
   والتطبيق بيحوّلها للإيميل الداخلي ده — الإيميل لوحده مش سر، وكلمة السر
   متخزنة في Firebase بس ومش موجودة في الكود خالص. */
var SUPERVISOR_EMAIL = 'bilal@mal3ab.app';
var listeners = [];
var cache = null;
/* أجزاء الحالة (ساعات فردية + ثابتة + إعدادات) — المستمعات اللحظية بتحدّث
   الجزء بتاعها من الـ snapshot نفسه، والحفظ بيحدّثها من الحالة المحفوظة،
   فالكاش دايمًا مبني من أحدث أجزاء معروفة. */
var parts = null;

function slotsMapToArray(map){
  return Object.keys(map || {}).map(function(k){
    var p = k.split('|');
    var v = map[k];
    return { date: p[0], hour: parseInt(p[1], 10), status: v.status, team: v.team || '' };
  });
}

/* دخول المشرف: اسم المستخدم «بلال» في الواجهة بيتحوّل للإيميل الداخلي،
   وكلمة السر بتتفحص في Firebase Auth — مش في الكود. */
export function signInSupervisor(username, password) {
  if (username !== 'بلال' || !auth) return Promise.reject(new Error('bad credentials'));
  return signInWithEmailAndPassword(auth, SUPERVISOR_EMAIL, password);
}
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

function toState(slots, fixed, settings) {
  var s = { version: 2, settings: settings, fixedWeekly: fixed, slots: {} };
  slots.forEach(function (r) { s.slots[r.date + '|' + r.hour] = { status: r.status, team: r.team || '' }; });
  return s;
}

export async function initFirebase(config) {
  getDb(config);

  var settingsSnap = await getDoc(doc(db, 'settings', 'main'));
  var settings = settingsSnap.exists() ? settingsSnap.data() : {
    supervisorPhone: '',
    team: [
      {name: 'علاء الوصيف', role: 'كابتن'},
      {name: 'محمد السعيد (أبو عمار)', role: 'كابتن'},
      {name: 'محمد مسعد', role: 'مهندس'},
      {name: 'بلال رفعت (الكابتانو)', role: 'المشرف العام لملعب المحترف'}
    ]
  };
  var slotsSnap = await getDocs(collection(db, 'slots'));
  var fixedSnap = await getDocs(collection(db, 'fixed_teams'));
  parts = {
    slots: slotsSnap.docs.map(function (d) { return d.data(); }),
    fixed: fixedSnap.docs.map(function (d) { return d.data(); }),
    settings: settings
  };
  cache = toState(parts.slots, parts.fixed, parts.settings);

  // تحديث لحظي فوري: كل مجموعة ليها مستمع بياخد بياناتها من الـ snapshot
  // نفسه (الـ snapshot فيه كل الوثائق)، من غير ما نرجع نقرأ من السيرفر
  // تاني — القراءة الإضافية دي كانت بتأخّر ظهور التغيير حوالي نص ثانية.
  // التحديثات المتتالية من نفس الحفظ بتتجمع في رسمة واحدة (debounce 50ms)
  // عشان لو الحفظ كتب في كذا مجموعة ورا بعض، الشاشة تتحدث مرة واحدة.
  var notifyTimer = null;
  function scheduleNotify() {
    if (notifyTimer) clearTimeout(notifyTimer);
    notifyTimer = setTimeout(function () {
      notifyTimer = null;
      if (!parts) return;
      cache = toState(parts.slots, parts.fixed, parts.settings);
      notify();
    }, 50);
  }
  onSnapshot(collection(db, 'slots'), function (snap) {
    parts.slots = snap.docs.map(function (d) { return d.data(); });
    scheduleNotify();
  });
  onSnapshot(collection(db, 'fixed_teams'), function (snap) {
    parts.fixed = snap.docs.map(function (d) { return d.data(); });
    scheduleNotify();
  });
  onSnapshot(doc(db, 'settings', 'main'), function (snap) {
    if (snap.exists()) { parts.settings = snap.data(); scheduleNotify(); }
  });

  /* طابور الحفظ: كل حفظ بيستنى اللي قبله يخلص.
     (الإعلان هنا قبل الـ return عشان القيم تتسجّل — اللي بعد return ما بيتنفّذش.) */
  var saveQueue = Promise.resolve();
  return {
    load: function () { return cache; },
    /* الحفظ بالترتيب ورا بعض، مش بالتوازي: لو المشرف حجز ساعة وحجز اللي
       بعدها بسرعة، الحفظ التاني كان بيقرأ السيرفر قبل ما الحفظ الأولاني
       يخلص، فيلاقي الساعة الأولى مش موجودة لسه فيمسحها — فالحجز الأول
       كان بيضيع. دلوقتي كل حفظ بيستنى اللي قبله يخلص تمامًا. */
    save: function (state) {
      cache = state;
      // حدّث الأجزاء من الحالة المحفوظة، عشان أي snapshot ييجي بعدها
      // ما يرجّعش الكاش لحالة قديمة.
      if (parts) {
        parts.slots = slotsMapToArray(state.slots);
        parts.fixed = state.fixedWeekly || [];
        parts.settings = state.settings;
      }
      var run = saveQueue.then(function () { return saveAll(state); });
      saveQueue = run.then(function () {}, function () {});
      return run;
    },
    onChange: function (fn) { listeners.push(fn); },
    signInSupervisor: signInSupervisor,
    onAdminAuthChange: onAdminAuthChange,
    signOutAdmin: signOutAdmin,
    countVisit: countVisit
  };

  /* حفظ تدريجي (diff) بدل مسح كل حاجة وإعادة كتابتها:
     الطريقة القديمة كانت بتمسح كل وثائق الساعات وبعدين تكتبها تاني
     واحدة واحدة — وبين المسح والكتابة، التحديث اللحظي كان بيقرأ
     المجموعة وهي فاضية، فالموبايل كان بيشوف كل الساعات فاضية لحظة
     وبعدين ترجع — هو ده الدروب اللي كان بيحصل.
     دلوقتي: بنمسح بس اللي اتشال فعلًا، وبنكتب بس اللي اتغير فعلًا،
     فمفيش لحظة فاضية في النص خالص.
     والتلات مجموعات (إعدادات + فردية + ثابتة) بيتحفظوا بالتوازي —
     مستقلين عن بعض — والكتابات جوه كل مجموعة بالتوازي برده،
     فكتابة الساعة توصل للسيرفر وتظهر عند الكل أسرع. */
  async function saveAll(state) {
    await Promise.all([
      setDoc(doc(db, 'settings', 'main'), state.settings, { merge: true }),
      saveSlotsDiff(state),
      saveFixedDiff(state)
    ]);
  }

  async function saveSlotsDiff(state) {
    var existing = await getDocs(collection(db, 'slots'));
    var want = state.slots; // { 'date|hour': {status, team} }
    var existingMap = {};
    existing.docs.forEach(function (d) { existingMap[d.id] = d.data(); });
    var ops = [];
    existing.docs.forEach(function (d) { if (!want[d.id]) ops.push(deleteDoc(d.ref)); });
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
    var fExisting = await getDocs(collection(db, 'fixed_teams'));
    var fWant = {};
    state.fixedWeekly.forEach(function (f) { fWant[f.weekday + '-' + f.hour] = f; });
    var fCurMap = {};
    fExisting.docs.forEach(function (d) { fCurMap[d.id] = d.data(); });
    var fOps = [];
    fExisting.docs.forEach(function (d) { if (!fWant[d.id]) fOps.push(deleteDoc(d.ref)); });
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
}
