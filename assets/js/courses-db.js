/* =========================================================
   COURSES DATA SERVICE (Firestore)
   =========================================================
   Replaces the old localStorage-only "database". Every visitor,
   on every device/browser, reads the same course data from
   Firestore. Only admins (enforced by firestore.rules) can write.

   Firestore layout:
     courses/{courseId}
       title, description, category, thumbnail, instructor,
       status ('published'|'upcoming'), order, createdAt
     courses/{courseId}/modules/{moduleId}
       title, order
     courses/{courseId}/modules/{moduleId}/lessons/{lessonId}
      title, description, duration, videoUrl, resources[], order, isFreePreview
     enrollments/{uid}_{courseId}
       userId, courseId, status, paymentMethod, transactionId,
       requestedAt, approvedAt, approvedBy, accessSource
     progress/{uid}/courses/{courseId}
       completedLessons[], lastLessonId, lastUpdated, completion
   ========================================================= */

import { db, isFirebaseConfigured, auth, storage } from './firebase-init.js';

let fs = null;
async function loadFirestore() {
  if (!fs) {
    fs = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
  }
  return fs;
}

export function isValidLessonVideoUrl(url) {
  return isValidYoutubeUrl(url) || isMp4VideoUrl(url);
}

const enrollmentKey = (uid, courseId) => `${uid}_${courseId}`;

/* ---------- MP4 helpers ---------- */
export function isMp4VideoUrl(url) {
  if (!url) return false;
  const urlStr = String(url).trim().toLowerCase();
  return urlStr.endsWith('.mp4') || /\.mp4([?#]|$)/.test(urlStr);
}

/* ---------- YouTube helpers ---------- */
export function extractYoutubeId(url) {
  if (!url) return null;
  const value = String(url).trim();
  if (/^[\w-]{11}$/.test(value)) return value;
  try {
    const parsed = new URL(value);
    if (parsed.hostname === 'youtu.be') return parsed.pathname.slice(1).match(/^[\w-]{11}$/)?.[0] || null;
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(parsed.hostname)) {
      const candidate = parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).pop();
      return candidate && /^[\w-]{11}$/.test(candidate) ? candidate : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function getYoutubeEmbedUrl(url) {
  const id = extractYoutubeId(url);
  return id ? `https://www.youtube.com/embed/${id}?controls=1&rel=0&playsinline=1` : null;
}

export function isValidYoutubeUrl(url) {
  return !!extractYoutubeId(url);
}

const VIDEO_URL_FIELD_NAMES = new Set([
  'youtubeurl', 'videourl', 'youtube', 'video', 'url', 'youtubevideo'
]);

function normalizedFieldName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function getLessonVideoSource(lesson) {
  if (!lesson || typeof lesson !== 'object') return null;

  const values = Object.entries(lesson)
    .filter(([, value]) => typeof value === 'string' && value.trim())
    .map(([key, value]) => ({ key: normalizedFieldName(key), value: value.trim() }));
  const idValue = values.find(({ key }) => ['youtubevideoid', 'youtubeid', 'videoid'].includes(key))?.value || '';
  const orderedUrls = [
    ...values.filter(({ key }) => VIDEO_URL_FIELD_NAMES.has(key)).map(({ value }) => value),
    ...values.map(({ value }) => value)
  ];
  const youtubeUrl = orderedUrls.find(value => extractYoutubeId(value));
  if (youtubeUrl || idValue.match(/^[\w-]{11}$/)) {
    const id = extractYoutubeId(youtubeUrl || idValue);
    return { type: 'youtube', id, url: youtubeUrl || `https://www.youtube.com/watch?v=${id}` };
  }

  const mp4Url = orderedUrls.find(value => isMp4VideoUrl(value));
  return mp4Url ? { type: 'mp4', url: mp4Url } : null;
}

function normalizeLessonCatalogEntry(item) {
  if (!item || typeof item !== 'object') return null;

  const id = String(item.id || item.lessonId || '').trim();
  const title = String(item.title || '').trim();
  if (!id && !title) return null;

  return {
    ...item,
    id: id || title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
    title: title || 'Untitled lesson',
    duration: item.duration || '0 min',
    order: Number(item.order) || 0,
    isFreePreview: item.isFreePreview === true || item.freePreview === true,
    freePreview: item.isFreePreview === true || item.freePreview === true,
  };
}

function buildModuleLessonList(moduleDoc, lessonDocs = [], lessonCatalog = []) {
  const catalogById = new Map(
    lessonCatalog
      .map(normalizeLessonCatalogEntry)
      .filter(Boolean)
      .map(entry => [entry.id, entry])
  );
  const actualById = new Map(
    lessonDocs.map(item => [String(item.id), item])
  );
  const allLessonIds = Array.from(new Set([
    ...lessonDocs.map(item => String(item.id)),
    ...lessonCatalog.map(entry => String(normalizeLessonCatalogEntry(entry)?.id || ''))
  ])).filter(Boolean);

  return sortByOrder(allLessonIds.map((lessonId) => {
    const actual = actualById.get(lessonId) || {};
    const catalogEntry = catalogById.get(lessonId) || {};
    const lesson = {
      ...catalogEntry,
      ...actual,
      id: lessonId,
      title: actual.title || catalogEntry.title || 'Untitled lesson',
      duration: actual.duration || catalogEntry.duration || '0 min',
      order: Number(actual.order ?? catalogEntry.order ?? 0) || 0,
      moduleId: moduleDoc.id,
      moduleTitle: moduleDoc.title,
      isFreePreview: actual.isFreePreview === true || catalogEntry.isFreePreview === true || actual.freePreview === true || catalogEntry.freePreview === true,
      freePreview: actual.freePreview === true || catalogEntry.freePreview === true || actual.isFreePreview === true || catalogEntry.isFreePreview === true,
    };
    return lesson;
  }));
}

function sortByOrder(items) {
  return items.sort((left, right) => {
    const leftOrder = Number.isFinite(Number(left.order)) ? Number(left.order) : 0;
    const rightOrder = Number.isFinite(Number(right.order)) ? Number(right.order) : 0;
    return leftOrder - rightOrder;
  });
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const COURSE_CACHE_KEY = 'siam_course_catalog_cache_v3';
const LEGACY_COURSE_CACHE_KEY = 'siam_course_catalog_cache_v2';
const LIVE_CACHE_KEY = 'siam_live_archive_cache_v1';
const REMOVED_COURSE_IDS = new Set(['python-for-beginners-bangla']);
const REMOVED_COURSE_TITLES = new Set(['python for beginners (bangla)']);

const PUBLIC_PREVIEW_VIDEO_OVERRIDES = {
  vpMoUwqh9pGrYovnWVcf: {
    Hk9tiQAiALEtTgpuGCw9: 'https://www.youtube.com/watch?v=kqtD5dpn9C8'
  }
};

try { localStorage.removeItem(LEGACY_COURSE_CACHE_KEY); } catch {}
try { sessionStorage.removeItem(LEGACY_COURSE_CACHE_KEY); } catch {}

function isRemovedCourse(course) {
  return REMOVED_COURSE_IDS.has(String(course?.id || ''))
    || REMOVED_COURSE_TITLES.has(String(course?.title || '').trim().toLowerCase());
}

export function getDefaultCourses() {
  return [];
}

function readSessionCache(key) {
  try {
    const cached = JSON.parse(sessionStorage.getItem(key) || 'null');
    return cached && Date.now() - cached.timestamp < CACHE_TTL_MS ? cached.value : null;
  } catch {
    return null;
  }
}

function writeSessionCache(key, value) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ timestamp: Date.now(), value }));
  } catch {
    // Storage is optional; Firestore remains the source of truth.
  }
}

function readCourseCatalogCache() {
  const checkStorage = storageApi => {
    try {
      const cached = JSON.parse(storageApi.getItem(COURSE_CACHE_KEY) || 'null');
      return cached && Date.now() - cached.timestamp < CACHE_TTL_MS && Array.isArray(cached.value)
        ? cached.value.filter(course => !isRemovedCourse(course))
        : null;
    } catch {
      return null;
    }
  };
  return checkStorage(localStorage) || checkStorage(sessionStorage) || readSessionCache(COURSE_CACHE_KEY);
}

function writeCourseCatalogCache(value) {
  const publicCatalog = value.filter(course => !isRemovedCourse(course)).map(course => {
    const publicCourse = Object.fromEntries(Object.entries(course).filter(([key]) => (
      !['videoUrl', 'youtubeUrl', 'youtubeVideoId', 'videoId', 'accessStatus', 'accessSource', 'accessDenied', 'lessons'].includes(key)
    )));
    return {
      ...publicCourse,
      accessStatus: 'not_enrolled',
      accessSource: '',
      accessDenied: true,
      modules: (course.modules || []).map(module => ({
        ...Object.fromEntries(Object.entries(module).filter(([key]) => key !== 'lessons' && key !== 'lessonCatalog')),
        lessons: [],
        lessonCatalog: (module.lessonCatalog || []).map(lesson => Object.fromEntries(
          Object.entries(lesson).filter(([key]) => (
            !['videoUrl', 'youtubeUrl', 'youtubeVideoId', 'videoId', 'youtubeId', 'youtube', 'video'].includes(normalizedFieldName(key))
          ))
        ))
      }))
    };
  });
  writeSessionCache(COURSE_CACHE_KEY, publicCatalog);
}

function clearSessionCache(...keys) {
  try { keys.forEach(key => localStorage.removeItem(key)); } catch { }
  try { keys.forEach(key => sessionStorage.removeItem(key)); } catch { }
}

export async function fetchCourseEnrollment(uid, courseId) {
  if (!isFirebaseConfigured || !db || !uid || !courseId) return null;
  const { doc, getDoc } = await loadFirestore();
  const snapshot = await getDoc(doc(db, 'enrollments', enrollmentKey(uid, courseId)));
  return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
}

/* ---------- READ: public course metadata plus authorized lesson videos ---------- */
export async function fetchAllCourses({
  includeLessons = true,
  forceRefresh = false,
  onCatalogReady,
  onPageInfo,
  pageSize,
  cursor,
  courseId,
  lessonId,
} = {}) {
  if (!isFirebaseConfigured || !db) {
    throw new Error('Firebase is not configured; the course catalog cannot be loaded.');
  }
  const currentUser = auth?.currentUser || null;
  if (!includeLessons && !currentUser && pageSize && !forceRefresh && !cursor && !courseId) {
    const cached = readCourseCatalogCache();
    if (cached) {
      const cachedPage = cached.slice(0, pageSize);
      onCatalogReady?.(cachedPage);
      if (cached.length < pageSize) {
        onPageInfo?.({ cursor: null, hasMore: false });
        return cachedPage;
      }
      const { collection, getDocs, limit, orderBy, query } = await loadFirestore();
      const cursorSnapshot = await getDocs(query(collection(db, 'courses'), orderBy('order'), limit(pageSize + 1)));
      const pageDocs = cursorSnapshot.docs.slice(0, pageSize);
      onPageInfo?.({
        cursor: pageDocs.at(-1) || null,
        hasMore: cursorSnapshot.docs.length > pageSize,
      });
      return cachedPage;
    }
  }

  const loadFromFirestore = async () => {
    const { collection, doc, getDoc, getDocs, limit, orderBy, query, startAfter } = await loadFirestore();
    const isAdminUser = currentUser?.email?.toLowerCase() === 'mdsiamahmmedloselovestroy@gmail.com';
    const isVerifiedUser = currentUser?.emailVerified === true;
    let coursesQuery;
    if (courseId) {
      coursesQuery = getDoc(doc(db, 'courses', courseId)).then(snapshot => ({
        docs: snapshot.exists() ? [snapshot] : [],
        empty: !snapshot.exists(),
        metadata: snapshot.metadata,
      }));
    } else if (pageSize) {
      const filters = [orderBy('order'), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize + 1)];
      coursesQuery = getDocs(query(collection(db, 'courses'), ...filters));
    } else {
      coursesQuery = getDocs(query(collection(db, 'courses'), limit(100)));
    }
    const coursesRequest = Promise.race([
      coursesQuery,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Course catalog timed out while loading.')), 3500))
    ]);

    let accessRequest = Promise.resolve(null);
    if (isVerifiedUser && currentUser.email) {
      accessRequest = Promise.race([
        getDoc(doc(db, 'authorized_users', currentUser.email.toLowerCase())),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Authorized user access timed out.')), 2500))
      ]).catch(error => {
        console.warn('Email authorization unavailable:', error.code || error.message);
        return null;
      });
    }

    const [coursesSnap, accessSnap] = await Promise.all([coursesRequest, accessRequest]);
    if (coursesSnap.empty) {
      if (coursesSnap.metadata?.fromCache) {
        throw new Error('The offline Firestore cache has no course catalog data.');
      }
      if (!includeLessons && !currentUser && !cursor && !courseId) writeCourseCatalogCache([]);
      onCatalogReady?.([]);
      onPageInfo?.({ cursor: null, hasMore: false });
      return [];
    }

    const pageDocs = pageSize ? coursesSnap.docs.slice(0, pageSize) : coursesSnap.docs;
    onPageInfo?.({
      cursor: pageDocs.at(-1) || cursor || null,
      hasMore: Boolean(pageSize && coursesSnap.docs.length > pageSize),
    });
    const accessData = accessSnap?.exists() ? accessSnap.data() : null;
    const emailAccess = accessData?.access === 'granted';
    const courseAccessIds = Array.isArray(accessData?.courseIds) ? accessData.courseIds : [];

    const courseDocs = sortByOrder(pageDocs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(course => !isRemovedCourse(course)));
    const moduleRequests = courseDocs.map(course => {
      if (!includeLessons && course.status !== 'published') return Promise.resolve({ snapshot: { docs: [] } });
      return Promise.race([
        getDocs(query(collection(db, 'courses', course.id, 'modules'), limit(100))),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Modules for ${course.id} timed out.`)), 2500))
      ]).then(snapshot => ({ snapshot })).catch(error => {
        if (includeLessons) return { error };
        console.warn(`Course metadata unavailable for ${course.id}:`, error.code || error.message);
        return { snapshot: { docs: [] } };
      });
    });
    const authorizedCourseDocs = await Promise.all(courseDocs.map(async course => {
      const enrollment = currentUser
        ? await fetchCourseEnrollment(currentUser.uid, course.id).catch(error => {
          console.warn(`Enrollment unavailable for course ${course.id}:`, error.code || error.message);
          return null;
        })
        : null;
      const legacyAccess = isVerifiedUser && emailAccess && (!courseAccessIds.length || courseAccessIds.includes(course.id));
      const hasAccess = isAdminUser || enrollment?.status === 'approved' || (legacyAccess && enrollment?.status !== 'revoked');
      const accessStatus = isAdminUser || hasAccess ? 'approved' : enrollment?.status || 'not_enrolled';
      if (!hasAccess) delete course.videoUrl;
      course.accessStatus = accessStatus;
      course.accessSource = enrollment?.accessSource || (legacyAccess ? 'legacy' : '');
      course.accessDenied = !hasAccess;
      return course;
    }));

    onCatalogReady?.(authorizedCourseDocs.map(course => ({
      ...course,
      lessons: Array.isArray(course.lessons) ? course.lessons : [],
      modules: Array.isArray(course.modules) ? course.modules : []
    })));

    const moduleResults = await Promise.all(moduleRequests);
    const failedModuleRequest = moduleResults.find(result => result.error);
    if (failedModuleRequest) throw failedModuleRequest.error;
    const modulesSnapshots = moduleResults.map(result => result.snapshot);
    const courses = await Promise.all(authorizedCourseDocs.map(async (course, courseIndex) => {
      const modulesSnap = modulesSnapshots[courseIndex];
      const hasAccess = course.accessStatus === 'approved';
      let previewLessonIndex = 0;
      let totalLessonCount = 0;
      const moduleCatalogs = sortByOrder(modulesSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }))).map(moduleDoc => {
        const moduleData = { ...moduleDoc };
        const catalog = Array.isArray(moduleDoc.lessonCatalog)
          ? sortByOrder(moduleDoc.lessonCatalog.map(normalizeLessonCatalogEntry).filter(Boolean))
          : [];
        const lessonMetadata = catalog.map(lesson => {
          const isFreePreview = previewLessonIndex < 2;
          previewLessonIndex += 1;
          return { ...lesson, isFreePreview, freePreview: isFreePreview, moduleId: moduleDoc.id, moduleTitle: moduleDoc.title };
        });
        totalLessonCount += lessonMetadata.length;
        return { moduleData, catalog, lessonMetadata };
      });
      const lessonToLoadId = lessonId || (
        hasAccess
          ? moduleCatalogs.flatMap(module => module.lessonMetadata)[0]?.id
          : moduleCatalogs.flatMap(module => module.lessonMetadata).find(lesson => lesson.freePreview)?.id
      );

      const modules = await Promise.all(moduleCatalogs.map(async ({ moduleData, catalog, lessonMetadata }) => {
        let lessons = lessonMetadata;
        const selectedLesson = lessonMetadata.find(lesson => lesson.id === lessonToLoadId);
        const loadSelectedLesson = Boolean(
          includeLessons && courseId && selectedLesson
          && (hasAccess || selectedLesson.freePreview)
        );
        const loadAllLessons = Boolean(includeLessons && !courseId);
        if (loadSelectedLesson || (loadAllLessons && (hasAccess || lessonMetadata.some(lesson => lesson.freePreview) || catalog.length))) {
          try {
            let actualLessons;
            if (loadSelectedLesson) {
              const lessonSnapshot = await Promise.race([
                getDoc(doc(db, 'courses', course.id, 'modules', moduleData.id, 'lessons', selectedLesson.id)),
                new Promise((_, reject) => setTimeout(() => reject(new Error(`Lesson ${selectedLesson.id} timed out.`)), 2500))
              ]);
              actualLessons = lessonSnapshot.exists()
                ? [{ id: lessonSnapshot.id, moduleId: moduleData.id, moduleTitle: moduleData.title, ...lessonSnapshot.data() }]
                : [];
            } else {
              const lessonsSnap = await Promise.race([
                getDocs(query(collection(db, 'courses', course.id, 'modules', moduleData.id, 'lessons'), limit(200))),
                new Promise((_, reject) => setTimeout(() => reject(new Error(`Lessons for ${moduleData.id} timed out.`)), 2500))
              ]);
              actualLessons = lessonsSnap.docs.map(snapshot => ({
                id: snapshot.id,
                moduleId: moduleData.id,
                moduleTitle: moduleData.title,
                ...snapshot.data(),
              }));
            }

            if (actualLessons.length) {
              lessons = buildModuleLessonList(moduleData, actualLessons, catalog);
            } else if (loadSelectedLesson) {
              lessons = hasAccess ? lessonMetadata : lessonMetadata.filter(lesson => lesson.freePreview);
            } else if (hasAccess) {
              lessons = lessonMetadata;
            } else {
              lessons = lessonMetadata.filter(lesson => lesson.freePreview).map(lesson => ({ ...lesson }));
            }
          } catch (error) {
            const previewLessons = courseId
              ? lessonMetadata.filter(lesson => lesson.freePreview && lesson.id === selectedLesson?.id)
              : lessonMetadata.filter(lesson => lesson.freePreview);
            if (courseId) {
              lessons = previewLessons;
              console.warn(`Lesson unavailable for course ${course.id}:`, error.code || error.message);
              moduleData.lessons = lessons;
              moduleData.lessonCatalog = lessonMetadata.length ? lessonMetadata : catalog;
              return moduleData;
            }
            lessons = await Promise.all(previewLessons.map(async (lesson) => {
              try {
                const previewSnapshot = await getDoc(doc(
                  db,
                  'courses',
                  course.id,
                  'modules',
                  moduleData.id,
                  'lessons',
                  lesson.id
                ));
                return previewSnapshot.exists()
                  ? { ...lesson, ...previewSnapshot.data(), id: lesson.id, moduleId: moduleData.id, moduleTitle: moduleData.title, isFreePreview: true, freePreview: true }
                  : { ...lesson };
              } catch (previewError) {
                console.warn(`Free preview lesson unavailable for ${course.id}/${lesson.id}:`, previewError.code || previewError.message);
                return { ...lesson };
              }
            }));
            console.warn(`Lessons unavailable for course ${course.id}:`, error.code || error.message);
          }
        }
        moduleData.lessons = lessons;
        moduleData.lessonCatalog = lessonMetadata.length ? lessonMetadata : catalog;
        return moduleData;
      }));

      course.modules = modules;
      course.lessons = modules.flatMap(module => module.lessons || []);
      const previewOverrides = PUBLIC_PREVIEW_VIDEO_OVERRIDES[course.id] || {};
      course.lessons = course.lessons.map(lesson => {
        const videoUrl = previewOverrides[lesson.id];
        if (!videoUrl || getLessonVideoSource(lesson)) return lesson;
        return {
          ...lesson,
          videoUrl,
          youtubeUrl: videoUrl,
          youtubeVideoId: extractYoutubeId(videoUrl)
        };
      });
      course.modules = course.modules.map(module => ({
        ...module,
        lessons: (module.lessons || []).map(lesson => {
          const videoUrl = previewOverrides[lesson.id];
          if (!videoUrl || getLessonVideoSource(lesson)) return lesson;
          return { ...lesson, videoUrl, youtubeUrl: videoUrl, youtubeVideoId: extractYoutubeId(videoUrl) };
        })
      }));
      course.totalLessonCount = totalLessonCount;
      return course;
    }));

    if (!includeLessons && !currentUser && !cursor && !courseId) writeCourseCatalogCache(courses);
    return courses;
  };

  try {
    return await loadFromFirestore();
  } catch (error) {
    console.error('Course catalog request failed:', error);
    throw error;
  }
}

/* ---------- ADMIN WRITES (rejected server-side by firestore.rules unless role=='admin') ---------- */

export async function createCourse(courseData) {
  const { collection, addDoc, serverTimestamp } = await loadFirestore();
  const result = await addDoc(collection(db, 'courses'), {
    title: courseData.title || 'Untitled course',
    description: courseData.description || '',
    category: courseData.category || 'General',
    language: courseData.language || '',
    thumbnail: courseData.thumbnail || '',
    videoUrl: courseData.videoUrl || '',
    price: Math.max(0, Number(courseData.price) || 0),
    discountPrice: Math.max(0, Number(courseData.discountPrice) || 0),
    instructor: courseData.instructor || 'CodeWithSiam',
    status: courseData.status || 'published',
    showOnIndex: courseData.showOnIndex === true,
    order: Number(courseData.order) || 0,
    createdAt: serverTimestamp(),
  });
  clearSessionCache(COURSE_CACHE_KEY);
  return result;
}

export async function updateCourse(courseId, courseData) {
  const { doc, updateDoc } = await loadFirestore();
  const result = await updateDoc(doc(db, 'courses', courseId), courseData);
  clearSessionCache(COURSE_CACHE_KEY);
  return result;
}

export async function findUserByEmail(email) {
  const { collection, getDocs } = await loadFirestore();
  const snap = await getDocs(collection(db, 'users'));
  const normalizedEmail = String(email).trim().toLowerCase();
  const userDoc = snap.docs.find(item => String(item.data().email || '').toLowerCase() === normalizedEmail);
  return userDoc ? { id: userDoc.id, ...userDoc.data() } : null;
}

export async function updateUserAccess(uid, data) {
  const { doc, updateDoc } = await loadFirestore();
  return updateDoc(doc(db, 'users', uid), data);
}

export async function grantEmailAccess(email, courseId = '') {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) throw new Error('Gmail address is required.');
  const { doc, getDoc, setDoc, serverTimestamp, arrayUnion } = await loadFirestore();
  const accessRef = doc(db, 'authorized_users', normalizedEmail);
  const existing = await getDoc(accessRef);
  const payload = {
    email: normalizedEmail,
    access: 'granted',
    updatedAt: serverTimestamp(),
  };
  if (courseId && (!existing.exists() || existing.data().access !== 'granted' || Array.isArray(existing.data().courseIds))) {
    payload.courseIds = existing.exists() && Array.isArray(existing.data().courseIds)
      ? arrayUnion(courseId)
      : [courseId];
  }
  return setDoc(accessRef, payload, { merge: true });
}

export async function revokeEmailAccess(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) throw new Error('Gmail address is required.');
  const { doc, setDoc, serverTimestamp } = await loadFirestore();
  return setDoc(doc(db, 'authorized_users', normalizedEmail), {
    email: normalizedEmail,
    access: 'revoked',
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

export async function createPaymentSubmission(paymentData) {
  if (!auth?.currentUser || auth.currentUser.uid !== paymentData.userId) {
    throw new Error('You must be signed in to submit a payment.');
  }
  const { collection, addDoc, doc, setDoc, serverTimestamp } = await loadFirestore();
  const payment = await addDoc(collection(db, 'payments'), {
    userId: auth.currentUser.uid,
    studentName: paymentData.studentName || auth.currentUser.displayName || '',
    studentEmail: String(paymentData.studentEmail || auth.currentUser.email || '').trim(),
    courseId: paymentData.courseId || '',
    courseTitle: paymentData.courseTitle || '',
    amount: Number(paymentData.amount) || 0,
    paidAmount: Number(paymentData.paidAmount ?? paymentData.amount) || 0,
    paidCurrency: paymentData.paidCurrency || 'BDT',
    method: paymentData.method || '',
    transactionId: String(paymentData.transactionId || '').trim(),
    phone: String(paymentData.phone || '').trim(),
    paymentDate: paymentData.paymentDate || '',
    screenshotUrl: paymentData.screenshotUrl || '',
    status: 'pending',
    submittedAt: serverTimestamp(),
  });
  await setDoc(doc(db, 'enrollments', enrollmentKey(auth.currentUser.uid, paymentData.courseId)), {
    userId: auth.currentUser.uid,
    courseId: paymentData.courseId || '',
    status: 'pending',
    paymentMethod: paymentData.method || '',
    transactionId: String(paymentData.transactionId || '').trim(),
    paymentId: payment.id,
    requestedAt: serverTimestamp(),
    accessSource: 'payment',
  });
  return payment;
}

export async function createFreeCourseEnrollmentRequest(uid, courseId, student = {}) {
  if (!auth?.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('You must be signed in to enroll.');
  }
  const { doc, getDoc } = await loadFirestore();
  const enrollmentRef = doc(db, 'enrollments', enrollmentKey(uid, courseId));
  const existing = await getDoc(enrollmentRef);
  if (existing.exists()) {
    const data = existing.data();
    if (data.status === 'pending' || data.status === 'approved') {
      return { id: data.paymentId || existing.id, ...data };
    }
  }
  return createPaymentSubmission({
    userId: uid,
    courseId,
    courseTitle: student.courseTitle || '',
    studentName: student.studentName || auth.currentUser.displayName || '',
    studentEmail: student.studentEmail || auth.currentUser.email || '',
    amount: 0,
    paidAmount: 0,
    paidCurrency: 'BDT',
    method: 'free',
    transactionId: '',
    phone: student.phone || '',
  });
}

export async function setCourseEnrollmentAccess({ uid, courseId, status, accessSource = 'manual', paymentMethod = '', transactionId = '' }) {
  if (!uid || !courseId || !['approved', 'revoked'].includes(status)) throw new Error('A student, course, and valid access state are required.');
  const { doc, setDoc, serverTimestamp } = await loadFirestore();
  return setDoc(doc(db, 'enrollments', enrollmentKey(uid, courseId)), {
    userId: uid,
    courseId,
    status,
    paymentMethod,
    transactionId,
    accessSource,
    approvedAt: status === 'approved' ? serverTimestamp() : null,
    approvedBy: status === 'approved' ? auth?.currentUser?.uid || '' : '',
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

export async function uploadPaymentScreenshot(file, userId, paymentId, onProgress) {
  if (!storage || !file || !userId || !paymentId) throw new Error('Payment screenshot upload is unavailable.');
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image screenshot.');
  const storageModule = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js');
  const { ref, uploadBytesResumable, getDownloadURL } = storageModule;
  const fileRef = ref(storage, `payment-proofs/${userId}/${paymentId}`);
  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(fileRef, file, { contentType: file.type, customMetadata: { paymentId, userId } });
    task.on('state_changed', snapshot => onProgress?.((snapshot.bytesTransferred / snapshot.totalBytes) * 100), reject, async () => {
      try { resolve(await getDownloadURL(fileRef)); } catch (error) { reject(error); }
    });
  });
}

export async function updatePaymentScreenshot(paymentId, screenshotUrl) {
  const { doc, updateDoc } = await loadFirestore();
  return updateDoc(doc(db, 'payments', paymentId), { screenshotUrl });
}

export async function fetchUserPayments(uid) {
  if (!uid) return [];
  const { collection, getDocs, query, where } = await loadFirestore();
  const snap = await getDocs(query(collection(db, 'payments'), where('userId', '==', uid)));
  return snap.docs.map(item => ({ id: item.id, ...item.data() })).sort((left, right) => {
    const leftTime = left.submittedAt?.toMillis?.() || new Date(left.submittedAt || 0).getTime();
    const rightTime = right.submittedAt?.toMillis?.() || new Date(right.submittedAt || 0).getTime();
    return rightTime - leftTime;
  });
}

export async function fetchAllPayments() {
  const { collection, getDocs, query, orderBy } = await loadFirestore();
  const snap = await getDocs(query(collection(db, 'payments'), orderBy('submittedAt', 'desc')));
  return snap.docs.map(item => ({ id: item.id, ...item.data() }));
}

export async function fetchAllEnrollments() {
  const { collection, getDocs } = await loadFirestore();
  const snap = await getDocs(collection(db, 'enrollments'));
  return snap.docs.map(item => ({ id: item.id, ...item.data() }));
}

export async function fetchAdminDashboardStats() {
  const { collection, getDocs } = await loadFirestore();
  const [usersSnap, paymentsSnap, postsSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'payments')),
    getDocs(collection(db, 'communityPosts')),
  ]);
  return {
    students: usersSnap.size,
    pendingPayments: paymentsSnap.docs.filter(item => item.data().status === 'pending').length,
    communityPosts: postsSnap.size,
  };
}

export async function fetchAdminActivityLog(limitCount = 25) {
  if (!isFirebaseConfigured || !db) return [];
  const { collection, getDocs, orderBy, query, limit } = await loadFirestore();
  const snapshot = await getDocs(query(collection(db, 'adminActivity'), orderBy('createdAt', 'desc'), limit(limitCount)));
  return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
}

export async function logAdminActivity(action, details = {}) {
  if (!isFirebaseConfigured || !db) return null;
  const { addDoc, collection, serverTimestamp } = await loadFirestore();
  const adminName = auth?.currentUser?.displayName || auth?.currentUser?.email || 'Admin';
  const adminEmail = auth?.currentUser?.email || 'admin@codewithsiam.com';
  const entry = {
    action: String(action || 'Admin action').trim(),
    description: String(details.description || '').trim(),
    page: String(details.page || 'admin').trim(),
    entityType: String(details.entityType || '').trim(),
    entityId: String(details.entityId || '').trim(),
    adminName,
    adminEmail,
    metadata: details.metadata || {},
    createdAt: serverTimestamp(),
  };
  return addDoc(collection(db, 'adminActivity'), entry);
}

export async function updatePayment(paymentId, data) {
  const { doc, updateDoc, serverTimestamp } = await loadFirestore();
  return updateDoc(doc(db, 'payments', paymentId), { ...data, reviewedAt: serverTimestamp() });
}

export async function deletePayment(paymentId) {
  const { doc, deleteDoc } = await loadFirestore();
  return deleteDoc(doc(db, 'payments', paymentId));
}

export async function fetchLiveSettings() {
  const cached = readSessionCache(`${LIVE_CACHE_KEY}_settings`);
  if (cached) return cached;
  const { doc, getDoc } = await loadFirestore();
  const snap = await getDoc(doc(db, 'settings', 'liveStream'));
  const settings = snap.exists() ? snap.data() : {};
  writeSessionCache(`${LIVE_CACHE_KEY}_settings`, settings);
  return settings;
}

export async function updateLiveSettings(data) {
  const { doc, setDoc, serverTimestamp } = await loadFirestore();
  const result = await setDoc(doc(db, 'settings', 'liveStream'), { ...data, updatedAt: serverTimestamp() }, { merge: true });
  clearSessionCache(`${LIVE_CACHE_KEY}_settings`);
  return result;
}

export async function fetchLiveSessions() {
  if (!isFirebaseConfigured || !db) return [];
  const cached = readSessionCache(LIVE_CACHE_KEY);
  if (cached) return cached;
  const { collection, getDocs, limit, orderBy, query } = await loadFirestore();
  const snapshot = await getDocs(query(collection(db, 'liveSessions'), orderBy('endedAt', 'desc'), limit(50)));
  const sessions = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  writeSessionCache(LIVE_CACHE_KEY, sessions);
  return sessions;
}

export async function fetchLiveSessionPage({ pageSize = 12, cursor = null } = {}) {
  if (!isFirebaseConfigured || !db) return { sessions: [], cursor, hasMore: false };
  const { collection, getDocs, limit, orderBy, query, startAfter } = await loadFirestore();
  const constraints = [orderBy('endedAt', 'desc'), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize + 1)];
  const snapshot = await getDocs(query(collection(db, 'liveSessions'), ...constraints));
  const pageDocs = snapshot.docs.slice(0, pageSize);
  return {
    sessions: pageDocs.map(item => {
      const session = item.data();
      const endedAt = session.endedAt?.toDate?.();
      return { id: item.id, ...session, endedAt: endedAt ? endedAt.toISOString() : session.endedAt };
    }),
    cursor: pageDocs.at(-1) || cursor,
    hasMore: snapshot.docs.length > pageSize,
  };
}

export async function createLiveSession(sessionData) {
  const { addDoc, collection, serverTimestamp } = await loadFirestore();
  const videoId = extractYoutubeId(sessionData.videoUrl || '');
  if (!videoId) throw new Error('A valid YouTube replay URL is required.');
  if (!String(sessionData.title || '').trim()) throw new Error('Live topic is required.');
  const result = await addDoc(collection(db, 'liveSessions'), {
    title: String(sessionData.title).trim(),
    category: String(sessionData.category || 'Live learning').trim(),
    thumbnail: String(sessionData.thumbnail || '').trim(),
    description: String(sessionData.description || '').trim(),
    videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
    youtubeVideoId: videoId,
    endedAt: serverTimestamp(),
  });
  clearSessionCache(LIVE_CACHE_KEY);
  return result;
}

export async function deleteLiveSession(sessionId) {
  const { doc, deleteDoc } = await loadFirestore();
  if (!sessionId) throw new Error('Replay id is required.');
  const result = await deleteDoc(doc(db, 'liveSessions', sessionId));
  clearSessionCache(LIVE_CACHE_KEY);
  return result;
}

export async function deleteCourse(courseId) {
  const { doc, deleteDoc, collection, getDocs } = await loadFirestore();
  // Clean up nested modules/lessons first (client-side cascade; fine at this scale).
  const modulesSnap = await getDocs(collection(db, 'courses', courseId, 'modules'));
  for (const moduleDoc of modulesSnap.docs) {
    const lessonsSnap = await getDocs(
      collection(db, 'courses', courseId, 'modules', moduleDoc.id, 'lessons')
    );
    for (const lessonDoc of lessonsSnap.docs) {
      await deleteDoc(doc(db, 'courses', courseId, 'modules', moduleDoc.id, 'lessons', lessonDoc.id));
    }
    await deleteDoc(doc(db, 'courses', courseId, 'modules', moduleDoc.id));
  }
  return deleteDoc(doc(db, 'courses', courseId));
}

export async function createModule(courseId, moduleData) {
  const { collection, addDoc } = await loadFirestore();
  return addDoc(collection(db, 'courses', courseId, 'modules'), {
    title: moduleData.title || 'New module',
    order: Number(moduleData.order) || 0,
  });
}

export async function updateModule(courseId, moduleId, moduleData) {
  const { doc, updateDoc } = await loadFirestore();
  return updateDoc(doc(db, 'courses', courseId, 'modules', moduleId), moduleData);
}

export async function deleteModule(courseId, moduleId) {
  const { doc, deleteDoc, collection, getDocs } = await loadFirestore();
  const lessonsSnap = await getDocs(collection(db, 'courses', courseId, 'modules', moduleId, 'lessons'));
  for (const lessonDoc of lessonsSnap.docs) {
    await deleteDoc(doc(db, 'courses', courseId, 'modules', moduleId, 'lessons', lessonDoc.id));
  }
  return deleteDoc(doc(db, 'courses', courseId, 'modules', moduleId));
}

export async function createLesson(courseId, moduleId, lessonData) {
  const videoUrl = lessonData.videoUrl || '';
  if (!videoUrl || (!isValidYoutubeUrl(videoUrl) && !isMp4VideoUrl(videoUrl))) {
    throw new Error('A valid YouTube URL or MP4 video URL is required.');
  }
  const { collection, addDoc } = await loadFirestore();
  const isYoutube = isValidYoutubeUrl(videoUrl);
  const lesson = {
    title: lessonData.title || 'New lesson',
    description: lessonData.description || '',
    duration: lessonData.duration || '0 min',
    videoUrl: videoUrl,
    youtubeVideoId: isYoutube ? extractYoutubeId(videoUrl) : '',
    youtubeUrl: isYoutube ? videoUrl : '',
    videoType: isYoutube ? 'youtube' : 'mp4',
    subtitleLanguage: lessonData.subtitleLanguage || '',
    isFreePreview: lessonData.isFreePreview === true || lessonData.freePreview === true,
    freePreview: lessonData.isFreePreview === true || lessonData.freePreview === true,
    published: lessonData.published !== false,
    showYoutubeLink: lessonData.showYoutubeLink === true,
    resources: Array.isArray(lessonData.resources) ? lessonData.resources : [],
    order: Number(lessonData.order) || 0,
  };
  const created = await addDoc(collection(db, 'courses', courseId, 'modules', moduleId, 'lessons'), lesson);
  await syncLessonCatalog(courseId, moduleId);
  return created;
}

export async function updateLesson(courseId, moduleId, lessonId, lessonData) {
  if ('videoUrl' in lessonData) {
    const videoUrl = lessonData.videoUrl || '';
    if (videoUrl && !isValidYoutubeUrl(videoUrl) && !isMp4VideoUrl(videoUrl)) {
      throw new Error('A valid YouTube URL or MP4 video URL is required.');
    }
  }
  const { doc, updateDoc } = await loadFirestore();

  const isYoutube = lessonData.videoUrl && isValidYoutubeUrl(lessonData.videoUrl);
  const isMp4 = lessonData.videoUrl && isMp4VideoUrl(lessonData.videoUrl);
  const updatePayload = {
    ...lessonData,
    ...(lessonData.videoUrl ? {
      youtubeVideoId: isYoutube ? extractYoutubeId(lessonData.videoUrl) : '',
      youtubeUrl: isYoutube ? lessonData.videoUrl : '',
      videoType: isYoutube ? 'youtube' : isMp4 ? 'mp4' : 'youtube'
    } : {})
  };

  const result = await updateDoc(doc(db, 'courses', courseId, 'modules', moduleId, 'lessons', lessonId), updatePayload);
  await syncLessonCatalog(courseId, moduleId);
  return result;
}

export async function syncLessonCatalog(courseId, moduleId) {
  const { collection, doc, getDocs, getDoc, setDoc } = await loadFirestore();
  const moduleRef = doc(db, 'courses', courseId, 'modules', moduleId);
  const moduleSnap = await getDoc(moduleRef);
  const existingCatalog = Array.isArray(moduleSnap.data()?.lessonCatalog)
    ? moduleSnap.data().lessonCatalog.map(normalizeLessonCatalogEntry).filter(Boolean)
    : [];
  const lessonsSnap = await getDocs(collection(db, 'courses', courseId, 'modules', moduleId, 'lessons'));
  const sortedLessons = sortByOrder(lessonsSnap.docs.map(item => {
    const lesson = item.data();
    const hasExplicitPreview = Object.prototype.hasOwnProperty.call(lesson, 'isFreePreview') || Object.prototype.hasOwnProperty.call(lesson, 'freePreview');
    return { id: item.id, title: lesson.title || 'Video', duration: lesson.duration || '0 min', order: Number(lesson.order) || 0, hasExplicitPreview, isFreePreview: lesson.isFreePreview === true || lesson.freePreview === true, freePreview: lesson.isFreePreview === true || lesson.freePreview === true };
  }));
  const catalog = sortedLessons.length
    ? sortedLessons.map((lesson, index) => {
      const isFreePreview = lesson.hasExplicitPreview ? lesson.isFreePreview : index < 2;
      return { id: lesson.id, title: lesson.title, duration: lesson.duration, order: lesson.order, isFreePreview, freePreview: isFreePreview };
    })
    : existingCatalog;

  if (moduleSnap.exists()) await setDoc(moduleRef, { lessonCatalog: catalog }, { merge: true });
}

export async function deleteLesson(courseId, moduleId, lessonId) {
  const { doc, deleteDoc } = await loadFirestore();
  const result = await deleteDoc(doc(db, 'courses', courseId, 'modules', moduleId, 'lessons', lessonId));
  await syncLessonCatalog(courseId, moduleId);
  return result;
}

/* ---------- VIDEO UPLOAD (for MP4 files to Firebase Storage) ---------- */
export async function uploadLessonVideo(file, courseId, moduleId, onProgress) {
  if (!isFirebaseConfigured) throw new Error('Firebase is not configured');
  if (!file) throw new Error('No file selected');
  if (!file.type.startsWith('video/')) throw new Error('Only video files are supported');

  const { storage } = await import('./firebase-init.js');
  if (!storage) throw new Error('Firebase Storage is not available');

  const storageModule = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js');
  const { ref, uploadBytesResumable, getDownloadURL } = storageModule;

  const storagePath = `lessons/${courseId}/${moduleId}/${Date.now()}-${file.name}`;
  const fileRef = ref(storage, storagePath);

  return new Promise((resolve, reject) => {
    const uploadTask = uploadBytesResumable(fileRef, file);
    uploadTask.on('state_changed',
      (snapshot) => {
        const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
        if (onProgress) onProgress(progress);
      },
      (error) => {
        reject(new Error('Video upload failed: ' + (error.message || 'Unknown error')));
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(fileRef);
          resolve(downloadUrl);
        } catch (error) {
          reject(new Error('Could not get download URL: ' + (error.message || 'Unknown error')));
        }
      }
    );
  });
}

/* ---------- PROGRESS (per authenticated user, cross-device) ---------- */

export async function fetchUserProgress(uid) {
  if (!isFirebaseConfigured || !db || !uid) return {};
  const cacheKey = `siam_progress_cache_${uid}`;
  const cached = readSessionCache(cacheKey);
  if (cached) return cached;
  const { collection, getDocs, limit, query } = await loadFirestore();
  const snap = await getDocs(query(collection(db, 'progress', uid, 'courses'), limit(100)));
  const progress = {};
  snap.forEach((d) => {
    progress[d.id] = d.data();
  });
  writeSessionCache(cacheKey, progress);
  return progress;
}

export async function saveUserCourseProgress(uid, courseId, data) {
  if (!isFirebaseConfigured || !db || !uid) return;
  const { doc, setDoc, serverTimestamp } = await loadFirestore();
  try { sessionStorage.removeItem(`siam_progress_cache_${uid}`); } catch { }
  return setDoc(
    doc(db, 'progress', uid, 'courses', courseId),
    { ...data, lastUpdated: serverTimestamp() },
    { merge: true }
  );
}
