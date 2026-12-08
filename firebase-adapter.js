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
  cache = toState(
    slotsSnap.docs.map(function (d) { return d.data(); }),
    fixedSnap.docs.map(function (d) { return d.data(); }),
    settings
  );

  // تحديث لحظي: أي تغيير من المشرف يوصل لكل الفاتحين فورًا.
  // بس بانتظار 150ms بعد آخر تغيير (debounce) — عشان لما الحفظ يكتب
  // كذا وثيقة ورا بعض، ما نعملش تحديث لكل كتابة لوحدها ونلخبط الشاشة؛
  // بنستنى الكتابات تخلص وبعدين نحدث مرة واحدة بالبيانات النهائية.
  onSnapshot(collection(db, 'slots'), function () { scheduleRefresh(); });
  onSnapshot(collection(db, 'fixed_teams'), function () { scheduleRefresh(); });
  onSnapshot(doc(db, 'settings', 'main'), function () { scheduleRefresh(); });

  /* طابور الحفظ: كل حفظ بيستنى اللي قبله يخلص. وrefresh بيستنى أي حفظ شغال.
     (الإعلان هنا قبل الـ return عشان القيم تتسجّل — اللي بعد return ما بيتنفّذش.) */
  var saveQueue = Promise.resolve();
  var saveInFlight = null;
  return {
    load: function () { return cache; },
    /* الحفظ بالترتيب ورا بعض، مش بالتوازي: لو المشرف حجز ساعة وحجز اللي
       بعدها بسرعة، الحفظ التاني كان بيقرأ السيرفر قبل ما الحفظ الأولاني
       يخلص، فيلاقي الساعة الأولى مش موجودة لسه فيمسحها — فالحجز الأول
       كان بيضيع. دلوقتي كل حفظ بيستنى اللي قبله يخلص تمامًا. */
    save: function (state) {
      cache = state;
      var run = saveQueue.then(function () { return saveAll(state); });
      saveInFlight = run;
      saveQueue = run.then(function () {}, function () {});
      run.then(function () { if (saveInFlight === run) saveInFlight = null; },
               function () { if (saveInFlight === run) saveInFlight = null; });
      return run;
    },
    onChange: function (fn) { listeners.push(fn); },
    signInSupervisor: signInSupervisor,
    onAdminAuthChange: onAdminAuthChange,
    signOutAdmin: signOutAdmin,
    countVisit: countVisit
  };

  var refreshTimer = null;
  function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () { refreshTimer = null; refresh(); }, 50);
  }

  async function refresh() {
    if (saveInFlight) {
      /* فيه حفظ شغال — ما نقراش السيرفر دلوقتي: القراءة دي ممكن تجيب حالة
         من قبل الحفظ (الساعة لسه ما وصلتش السيرفر)، ولو رجّعنا الصفحة
         للحالة دي، الحفظ اللي بعدها هيمسح الساعة اللي لسه اتحجزت.
         استنى الحفظ يخلص وبعدين حدّث — والحفظ نفسه هيطلع snapshot
         جديد يجدول تحديث تاني. */
      try { await saveInFlight; } catch (e) {}
      scheduleRefresh();
      return;
    }
    /* القراءات التلاتة بالتوازي بدل ورا بعض — عشان التحديث اللحظي يوصل أسرع. */
    var results = await Promise.all([
      getDocs(collection(db, 'slots')),
      getDocs(collection(db, 'fixed_teams')),
      getDoc(doc(db, 'settings', 'main'))
    ]);
    var s2 = results[0], f2 = results[1], st2 = results[2];
    cache = toState(
      s2.docs.map(function (d) { return d.data(); }),
      f2.docs.map(function (d) { return d.data(); }),
      st2.exists() ? st2.data() : cache.settings
    );
    notify();
    window.dispatchEvent(new Event('mal3ab-state-changed'));
  }

  /* حفظ تدريجي (diff) بدل مسح كل حاجة وإعادة كتابتها:
     الطريقة القديمة كانت بتمسح كل وثائق الساعات وبعدين تكتبها تاني
     واحدة واحدة — وبين المسح والكتابة، التحديث اللحظي كان بيقرأ
     المجموعة وهي فاضية، فالموبايل كان بيشوف كل الساعات فاضية لحظة
     وبعدين ترجع — هو ده الدروب اللي كان بيحصل.
     دلوقتي: بنمسح بس اللي اتشال فعلًا، وبنكتب بس اللي اتغير فعلًا،
     فمفيش لحظة فاضية في النص خالص. */
  async function saveAll(state) {
    // الإعدادات (بدمج الحقول — عشان حقل زي بصمة الرقم السري ما يتمسحش
    // لو جهاز تاني كان محمّل نسخة قديمة من الإعدادات وحفظ بعدها)
    await setDoc(doc(db, 'settings', 'main'), state.settings, { merge: true });

    // الساعات الفردية: حذف اللي اتشال بس، وكتابة اللي اتغير بس
    var existing = await getDocs(collection(db, 'slots'));
    var want = state.slots; // { 'date|hour': {status, team} }
    var existingMap = {};
    existing.docs.forEach(function (d) { existingMap[d.id] = d.data(); });
    for (var i = 0; i < existing.docs.length; i++) {
      if (!want[existing.docs[i].id]) await deleteDoc(existing.docs[i].ref);
    }
    var keys = Object.keys(want);
    for (var j = 0; j < keys.length; j++) {
      var cur = existingMap[keys[j]];
      var w = want[keys[j]];
      if (!cur || cur.status !== w.status || (cur.team || '') !== (w.team || '')) {
        var parts = keys[j].split('|');
        await setDoc(doc(db, 'slots', keys[j]), {
          date: parts[0], hour: parseInt(parts[1], 10),
          status: w.status, team: w.team || ''
        });
      }
    }

    // الساعات الثابتة الأسبوعية: نفس الفكرة — حذف اللي اتشال بس، وكتابة اللي اتغير بس
    var fExisting = await getDocs(collection(db, 'fixed_teams'));
    var fWant = {};
    state.fixedWeekly.forEach(function (f) { fWant[f.weekday + '-' + f.hour] = f; });
    var fCurMap = {};
    fExisting.docs.forEach(function (d) { fCurMap[d.id] = d.data(); });
    for (var k = 0; k < fExisting.docs.length; k++) {
      if (!fWant[fExisting.docs[k].id]) await deleteDoc(fExisting.docs[k].ref);
    }
    var fKeys = Object.keys(fWant);
    for (var m = 0; m < fKeys.length; m++) {
      var fCur = fCurMap[fKeys[m]];
      var fw = fWant[fKeys[m]];
      if (!fCur || fCur.weekday !== fw.weekday || fCur.hour !== fw.hour || (fCur.team || '') !== (fw.team || '')) {
        await setDoc(doc(db, 'fixed_teams', fKeys[m]), {
          weekday: fw.weekday, hour: fw.hour, team: fw.team
        });
      }
    }
  }
}
