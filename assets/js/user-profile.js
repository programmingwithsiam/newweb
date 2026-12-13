import { auth, db, getAppCheckToken } from './firebase-init.js';
import { observeAuthState, redirectToAuthPrompt } from './auth.js?v=20261001-auth-flow-1';
import { fetchAllCourses, fetchUserPayments } from './courses-db.js?v=20261213-smart-content-loading-1';

let currentUser = null;
let viewingUserId = null;
let userProfileData = null;
let authObserverStarted = false;
const communityApiOrigin = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? `http://${window.location.hostname}:3001`
  : window.location.origin;

const profileContent = document.getElementById('profileContent');
const profileLoading = document.getElementById('profileLoading');
const editProfileModal = document.getElementById('editProfileModal');
const editProfileBtn = document.getElementById('editProfileBtn');
const editProfileForm = document.getElementById('editProfileForm');

function escapeHtml(value) { const node = document.createElement('div'); node.textContent = String(value ?? ''); return node.innerHTML; }
function initials(name) { return String(name || 'Member').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase(); }
function relativeTime(value) { const date = value?.toDate?.() || new Date(value || 0); const diff = Date.now() - date.getTime(); const days = Math.floor(diff / 86400000); if (days === 0) return 'Today'; if (days === 1) return 'Yesterday'; if (days < 7) return `${days} days ago`; if (days < 30) return `${Math.floor(days / 7)} weeks ago`; return `${Math.floor(days / 30)} months ago`; }

async function getUserProfile(userId) {
  const { doc, getDoc, setDoc, serverTimestamp } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
  try {
    const publicRef = doc(db, 'publicProfiles', userId);
    const publicSnap = await getDoc(publicRef);
    if (publicSnap.exists()) {
      const profile = publicSnap.data();
      if (currentUser?.uid === userId) {
        const directoryRef = doc(db, 'publicDirectory', userId);
        const directorySnap = await getDoc(directoryRef);
        if (!directorySnap.exists()) {
          const name = String(profile.displayName || profile.name || 'Member').trim().slice(0, 120);
          await setDoc(directoryRef, {
            uid: userId,
            displayName: name,
            photoURL: profile.profilePicture || profile.photoURL || '',
            username: String(profile.username || '').slice(0, 30),
            searchName: String(profile.searchName || name.toLowerCase()).slice(0, 120),
            online: Boolean(profile.online),
            lastSeen: profile.lastSeen || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }, { merge: true });
        }
      }
      return { id: publicSnap.id, ...profile };
    }
    if (currentUser?.uid !== userId) return null;

    const privateSnap = await getDoc(doc(db, 'users', userId));
    if (!privateSnap.exists()) return null;
    const privateProfile = privateSnap.data();
    const name = String(privateProfile.name || currentUser.displayName || 'Member').trim().slice(0, 120);
    const publicProfile = {
      uid: userId,
      name,
      displayName: name,
      photoURL: privateProfile.photoURL || currentUser.photoURL || '',
      profilePicture: privateProfile.profilePicture || privateProfile.photoURL || currentUser.photoURL || '',
      coverPhoto: privateProfile.coverPhoto || '',
      coverURL: privateProfile.coverURL || '',
      username: String(privateProfile.username || '').slice(0, 30),
      searchName: name.toLowerCase(),
      bio: privateProfile.bio || '',
      location: privateProfile.location || '',
      website: privateProfile.website || '',
      learningRole: privateProfile.learningRole || '',
      skills: Array.isArray(privateProfile.skills) ? privateProfile.skills : [],
      followers: [],
      following: [],
      followersCount: 0,
      followingCount: 0,
      totalProjects: privateProfile.totalProjects || 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(publicRef, publicProfile, { merge: true });
    await setDoc(doc(db, 'publicDirectory', userId), {
      uid: userId,
      displayName: name,
      photoURL: publicProfile.profilePicture || publicProfile.photoURL,
      username: publicProfile.username,
      searchName: publicProfile.searchName,
      online: true,
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }, { merge: true });
    return { id: userId, ...publicProfile };
  } catch (error) {
    console.error('Error fetching user profile:', error);
    return null;
  }
}

async function getUserPosts(userId) {
  const { collection, query, where, getDocs, orderBy } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
  try {
    const q = query(collection(db, 'communityPosts'), where('authorUid', '==', userId), orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  } catch (error) {
    console.error('Error fetching user posts:', error);
    return [];
  }
}

async function renderMyCourses(userId) {
  const section = document.getElementById('myCoursesSection');
  const list = document.getElementById('myCoursesList');
  const count = document.getElementById('myCoursesCount');
  if (!section || !list || currentUser?.uid !== userId) return;
  section.classList.remove('hidden');
  try {
    const [courses, payments] = await Promise.all([fetchAllCourses({ includeLessons: false }), fetchUserPayments(userId)]);
    const latest = new Map();
    payments.forEach(payment => { if (!latest.has(payment.courseId)) latest.set(payment.courseId, payment); });
    const entries = [...latest.values()].map(payment => ({ payment, course: courses.find(item => item.id === payment.courseId) })).filter(item => item.course);
    count.textContent = `${entries.length} enrollment${entries.length === 1 ? '' : 's'}`;
    if (!entries.length) {
      list.innerHTML = '<p class="empty-message">You have not submitted a course enrollment yet.</p>';
      return;
    }
    list.innerHTML = entries.map(({ payment, course }) => {
      const status = ['approved', 'rejected', 'pending'].includes(payment.status) ? payment.status : 'pending';
      const statusText = status === 'approved' ? 'Active' : status === 'rejected' ? 'Enrollment rejected' : 'Payment verification pending';
      const action = status === 'approved' ? `<a class="my-course-action" href="/course?course=${encodeURIComponent(course.id)}">Continue Course <i class="fa-solid fa-arrow-right"></i></a>` : `<span class="my-course-message">${statusText}</span>`;
      return `<article class="my-course-card"><img src="${escapeHtml(course.thumbnail || 'assets/images/profile-siam-round.png')}" alt="${escapeHtml(course.title)} thumbnail" loading="lazy" decoding="async"><div class="my-course-copy"><span class="my-course-status ${status}">${statusText}</span><h3>${escapeHtml(course.title)}</h3><p>${escapeHtml(course.instructor || 'CodeWithSiam')}</p>${payment.rejectionReason && status === 'rejected' ? `<small>${escapeHtml(payment.rejectionReason)}</small>` : ''}${action}</div></article>`;
    }).join('');
  } catch (error) {
    list.innerHTML = `<p class="error-message">${escapeHtml(error.message || 'Courses could not be loaded.')}</p>`;
  }
}

async function isUserFollowing(followerUid, followeeUid) {
  if (!followerUid || !followeeUid) return false;
  const { doc, getDoc } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
  try {
    const followSnap = await getDoc(doc(db, 'follows', `${followerUid}_${followeeUid}`));
    if (followSnap.exists()) return true;
    const userRef = doc(db, 'publicProfiles', followerUid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const following = userSnap.data().following || [];
      return following.includes(followeeUid);
    }
    return false;
  } catch (error) {
    console.error('Error checking follow status:', error);
    return false;
  }
}

async function setCommunityFollow(followingUid, following) {
  if (!currentUser || currentUser.uid === followingUid) {
    throw new Error('Sign in to follow another Community member.');
  }
  const headers = {
    Authorization: `Bearer ${await currentUser.getIdToken()}`,
    'Content-Type': 'application/json',
  };
  try {
    headers['X-Firebase-AppCheck'] = await getAppCheckToken();
  } catch (error) {
    console.error('App Check token could not be obtained for the profile follow action:', error);
  }
  const response = await fetch(new URL('/api/toggle-follow', communityApiOrigin), {
    method: 'POST',
    headers,
    body: JSON.stringify({ followingUid, following }),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(`Community API returned an invalid response (${response.status}).`);
  }
  if (!response.ok) throw new Error(result.error || 'Follow status could not be updated.');
  return result;
}

async function followUser(followerUid, followeeUid) {
  if (currentUser?.uid !== followerUid) throw new Error('Sign in to follow another Community member.');
  await setCommunityFollow(followeeUid, true);
  return true;
}

async function unfollowUser(followerUid, followeeUid) {
  if (currentUser?.uid !== followerUid) throw new Error('Sign in to unfollow this Community member.');
  await setCommunityFollow(followeeUid, false);
  return true;
}

async function renderUserProfile() {
  if (!userProfileData) return;

  const isOwnProfile = currentUser?.uid === viewingUserId;

  // Update header info
  document.getElementById('profileName').textContent = userProfileData.name || 'Member';
  document.getElementById('profileUsername').textContent = '@' + (userProfileData.username || 'user');
  document.getElementById('profileRole').textContent = userProfileData.learningRole || 'Learning Role';
  document.getElementById('profileBio').textContent = userProfileData.bio || 'No bio yet';
  const profileMeta = document.getElementById('profileMeta');
  if (profileMeta) {
    const metadata = [userProfileData.location, userProfileData.website].filter(Boolean);
    profileMeta.innerHTML = metadata.map(value => value.startsWith('http')
      ? `<a href="${escapeHtml(value)}" target="_blank" rel="noopener">${escapeHtml(value.replace(/^https?:\/\//, ''))}</a>`
      : escapeHtml(value)).join(' · ');
    profileMeta.classList.toggle('hidden', metadata.length === 0);
  }

  // Update timestamps
  const joinDate = userProfileData.createdAt?.toDate?.() || new Date(userProfileData.createdAt || 0);
  document.getElementById('profileJoinDate').textContent = `Joined ${joinDate.toLocaleDateString('en-US', { year: 'numeric', month: 'short' })}`;
  document.getElementById('aboutJoinDate').textContent = joinDate.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  // Update profile picture
  const profileImage = userProfileData.profilePicture || userProfileData.photoURL;
  if (profileImage) {
    document.getElementById('profilePicture').src = profileImage;
    document.getElementById('profilePicture').alt = userProfileData.name || 'Profile picture';
  } else {
    document.getElementById('profilePicture').src = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect fill='%23101722' width='100' height='100'/%3E%3Ctext x='50' y='55' font-size='50' text-anchor='middle' fill='%23c9f35b' font-weight='bold'%3E${initials(userProfileData.name)}%3C/text%3E%3C/svg%3E`;
  }

  // Update cover photo
  const coverImage = userProfileData.coverPhoto || userProfileData.coverURL;
  if (coverImage) {
    document.getElementById('profileCover').src = coverImage;
  }

  // Update skills
  const skillsSection = document.getElementById('skillsSection');
  const skillsTags = document.getElementById('skillsTags');
  const aboutSkills = document.getElementById('aboutSkills');

  if (userProfileData.skills && userProfileData.skills.length > 0) {
    skillsSection.classList.remove('hidden');
    skillsTags.innerHTML = userProfileData.skills
      .map(skill => `<span class="skill-tag">${escapeHtml(skill)}</span>`)
      .join('');
    aboutSkills.innerHTML = userProfileData.skills
      .map(skill => `<span class="about-skill-tag">${escapeHtml(skill)}</span>`)
      .join('');
  } else {
    skillsSection.classList.add('hidden');
  }

  // Update bio in about tab
  document.getElementById('aboutBio').textContent = userProfileData.bio || 'No bio yet';

  // Update stats
  const userPosts = await getUserPosts(viewingUserId);
  document.getElementById('totalPosts').textContent = userPosts.length;
  document.getElementById('totalProjects').textContent = userProfileData.totalProjects || 0;
  document.getElementById('followerCount').textContent = userProfileData.followers?.length || 0;
  document.getElementById('followingCount').textContent = userProfileData.following?.length || 0;
  await renderMyCourses(viewingUserId);

  // Update action buttons
  if (isOwnProfile) {
    editProfileBtn.classList.remove('hidden');
  } else {
    if (!currentUser) {
      // Show message to sign in
      const messageBtn = document.getElementById('messageProfileBtn');
      messageBtn.textContent = 'Sign in to follow or message';
      messageBtn.classList.remove('hidden');
      messageBtn.addEventListener('click', () => redirectToAuthPrompt('Sign in to follow or message this member.'));
    } else {
      const followBtn = document.getElementById('followProfileBtn');
      const messageBtn = document.getElementById('messageProfileBtn');
      messageBtn.classList.remove('hidden');
      messageBtn.addEventListener('click', () => {
        window.location.href = '/community/messenger';
      });

      // Check if already following
      const isFollowing = await isUserFollowing(currentUser.uid, viewingUserId);
      followBtn.classList.remove('hidden');

      // Update follow button text and handler
      const updateFollowBtn = () => {
        followBtn.textContent = isFollowing
          ? '✓ Following'
          : '+ Follow';
        followBtn.className = isFollowing
          ? 'profile-action-btn follow-btn following'
          : 'profile-action-btn follow-btn';
      };

      updateFollowBtn();

      followBtn.addEventListener('click', async () => {
        followBtn.disabled = true;
        try {
          if (isFollowing) {
            await unfollowUser(currentUser.uid, viewingUserId);
          } else {
            await followUser(currentUser.uid, viewingUserId);
          }
          // Update UI
          const newFollowStatus = await isUserFollowing(currentUser.uid, viewingUserId);
          const followers = userProfileData.followers || [];
          if (newFollowStatus && !followers.includes(currentUser.uid)) {
            followers.push(currentUser.uid);
          } else if (!newFollowStatus) {
            const idx = followers.indexOf(currentUser.uid);
            if (idx > -1) followers.splice(idx, 1);
          }
          document.getElementById('followerCount').textContent = followers.length;
          followBtn.disabled = false;
          // Update isFollowing variable and button
          return isUserFollowing(currentUser.uid, viewingUserId).then(status => {
            if (status !== isFollowing) {
              // Refresh the page to update all follow statuses
              location.reload();
            }
          });
        } catch (error) {
          console.error('Error toggling follow:', error);
          followBtn.disabled = false;
        }
      });
    }
  }

  // Render posts
  const userPostsFeed = document.getElementById('userPostsFeed');
  if (userPosts.length > 0) {
    userPostsFeed.innerHTML = userPosts.map(post => `
      <article class="post-card" data-post-id="${escapeHtml(post.id)}">
        <div class="post-head">
          <span class="post-avatar">${post.avatarUrl ? `<img src="${escapeHtml(post.avatarUrl)}" alt="" loading="lazy" decoding="async">` : initials(post.authorName)}</span>
          <div>
            <strong>${escapeHtml(post.authorName || 'Member')}</strong>
            <time>${relativeTime(post.createdAt)}</time>
          </div>
        </div>
        <p class="post-text">${escapeHtml(post.text || '')}</p>
        ${post.imageData || post.imageUrl ? `<img class="post-image" src="${escapeHtml(post.imageData || post.imageUrl)}" alt="Post image" loading="lazy">` : ''}
      </article>
    `).join('');
  } else {
    userPostsFeed.innerHTML = '<p class="empty-message">No posts yet</p>';
  }

  profileLoading.classList.add('hidden');
  profileContent.classList.remove('hidden');
}

async function setupEditProfile() {
  if (!currentUser) return;

  // Set current values
  document.getElementById('editDisplayName').value = userProfileData.name || currentUser.displayName || '';
  document.getElementById('editUsername').value = userProfileData.username || '';
  document.getElementById('editBio').value = userProfileData.bio || '';
  document.getElementById('editLocation').value = userProfileData.location || '';
  document.getElementById('editWebsite').value = userProfileData.website || '';
  document.getElementById('editRole').value = userProfileData.learningRole || '';
  document.getElementById('editSkills').value = (userProfileData.skills || []).join(', ');
  document.getElementById('bioCount').textContent = document.getElementById('editBio').value.length;
  document.getElementById('editBio').oninput = event => { document.getElementById('bioCount').textContent = event.target.value.length; };

  // File input handlers
  document.getElementById('profilePictureBtn').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('editProfilePicture').click();
  });

  document.getElementById('coverPhotoBtn').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('editCoverPhoto').click();
  });

  document.getElementById('editProfilePicture').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      document.getElementById('profilePictureFileName').textContent = file.name;
      const preview = document.getElementById('profilePicturePreview');
      preview.src = URL.createObjectURL(file);
      preview.classList.remove('hidden');
    }
  });

  document.getElementById('editCoverPhoto').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      document.getElementById('coverPhotoFileName').textContent = file.name;
      const preview = document.getElementById('coverPhotoPreview');
      preview.src = URL.createObjectURL(file);
      preview.classList.remove('hidden');
    }
  });

  // Form submission
  editProfileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveProfileChanges();
  });
}

async function saveProfileChanges() {
  const status = document.getElementById('editStatus');
  const saveButton = editProfileForm.querySelector('button[type="submit"]');
  status.textContent = 'Saving...';
  status.className = 'form-status';
  saveButton.disabled = true;

  try {
    if (!currentUser || currentUser.uid !== viewingUserId) throw new Error('You can only edit your own profile.');
    const { doc, setDoc, serverTimestamp, collection, query, where, getDocs } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
    const { getStorage, ref, uploadBytes, getDownloadURL } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js');
    const displayName = document.getElementById('editDisplayName').value.trim();
    const username = document.getElementById('editUsername').value.trim().toLowerCase();
    const website = document.getElementById('editWebsite').value.trim();
    if (displayName.length < 2) throw new Error('Display name must be at least 2 characters.');
    if (displayName.length > 120) throw new Error('Display name must be 120 characters or fewer.');
    if (!/^[a-z0-9_]{3,30}$/.test(username)) throw new Error('Username must be 3-30 characters: letters, numbers, and underscores only.');
    if (website && !/^https?:\/\//i.test(website)) throw new Error('Website must start with https:// or http://.');
    const usernameMatches = await getDocs(query(collection(db, 'publicDirectory'), where('username', '==', username)));
    if (usernameMatches.docs.some(profile => profile.id !== currentUser.uid)) throw new Error('That username is already taken.');
    const storage = getStorage();
    const updates = {
      uid: currentUser.uid,
      name: displayName,
      username,
      bio: document.getElementById('editBio').value.trim(),
      location: document.getElementById('editLocation').value.trim(),
      website,
      learningRole: document.getElementById('editRole').value,
      skills: document.getElementById('editSkills').value
        .split(',')
        .map(s => s.trim())
        .filter(s => s),
      updatedAt: serverTimestamp()
    };

    // Handle profile picture upload
    const profilePictureFile = document.getElementById('editProfilePicture').files[0];
    if (profilePictureFile) {
      if (profilePictureFile.size > 5 * 1024 * 1024) {
        throw new Error('Profile picture must be smaller than 5 MB');
      }
      if (!profilePictureFile.type.startsWith('image/')) {
        throw new Error('Profile picture must be an image file');
      }

      const profilePicRef = ref(storage, `profile-pictures/${currentUser.uid}/picture.${profilePictureFile.type.split('/')[1]}`);
      status.textContent = 'Uploading profile picture...';
      await uploadBytes(profilePicRef, profilePictureFile);
      updates.profilePicture = await getDownloadURL(profilePicRef);
    }

    // Handle cover photo upload
    const coverPhotoFile = document.getElementById('editCoverPhoto').files[0];
    if (coverPhotoFile) {
      if (coverPhotoFile.size > 5 * 1024 * 1024) {
        throw new Error('Cover photo must be smaller than 5 MB');
      }
      if (!coverPhotoFile.type.startsWith('image/')) {
        throw new Error('Cover photo must be an image file');
      }

      const coverPhotoRef = ref(storage, `profile-pictures/${currentUser.uid}/cover.${coverPhotoFile.type.split('/')[1]}`);
      status.textContent = 'Uploading cover photo...';
      await uploadBytes(coverPhotoRef, coverPhotoFile);
      updates.coverPhoto = await getDownloadURL(coverPhotoRef);
    }

    // Update user profile in Firestore
    const userRef = doc(db, 'users', currentUser.uid);
    await setDoc(userRef, updates, { merge: true });
    const publicUpdates = {
      uid: currentUser.uid,
      name: displayName,
      displayName,
      username,
      searchName: displayName.toLowerCase().slice(0, 120),
      bio: updates.bio,
      location: updates.location,
      website: updates.website,
      learningRole: updates.learningRole,
      skills: updates.skills,
      updatedAt: serverTimestamp()
    };
    if (updates.profilePicture) {
      publicUpdates.profilePicture = updates.profilePicture;
      publicUpdates.photoURL = updates.profilePicture;
    }
    if (updates.coverPhoto) publicUpdates.coverPhoto = updates.coverPhoto;
    await setDoc(doc(db, 'publicProfiles', currentUser.uid), publicUpdates, { merge: true });
    await setDoc(doc(db, 'publicDirectory', currentUser.uid), {
      uid: currentUser.uid,
      displayName,
      photoURL: updates.profilePicture || userProfileData.profilePicture || userProfileData.photoURL || currentUser.photoURL || '',
      username,
      searchName: displayName.toLowerCase().slice(0, 120),
      online: true,
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }, { merge: true });
    const { updateProfile } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js');
    await updateProfile(currentUser, { displayName, photoURL: updates.profilePicture || currentUser.photoURL || null });

    status.textContent = 'Profile updated successfully!';
    status.className = 'form-status success';

    // Close modal and refresh profile
    setTimeout(() => {
      document.querySelector('[data-close-modal]').click();
      location.reload();
    }, 1500);
  } catch (error) {
    console.error('Error saving profile:', error);
    status.textContent = error.message || 'Failed to save profile. Try again.';
    status.className = 'form-status error';
  } finally {
    saveButton.disabled = false;
  }
}

function setupTabs() {
  const tabButtons = document.querySelectorAll('.profile-tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabName = btn.dataset.tab;

      // Remove active class from all
      tabButtons.forEach(b => b.classList.remove('active'));
      tabPanes.forEach(p => p.classList.remove('active'));

      // Add active class to clicked
      btn.classList.add('active');
      document.getElementById(tabName + 'Tab').classList.add('active');
    });
  });
}

function setupModals() {
  const editProfileModal = document.getElementById('editProfileModal');
  const followersModal = document.getElementById('followersModal');
  const followingModal = document.getElementById('followingModal');

  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      editProfileModal?.classList.add('hidden');
      followersModal?.classList.add('hidden');
      followingModal?.classList.add('hidden');
    });
  });

  // Edit profile button
  editProfileBtn.addEventListener('click', () => {
    setupEditProfile();
    editProfileModal.classList.remove('hidden');
  });

  // Modal close on background click
  editProfileModal.addEventListener('click', (e) => {
    if (e.target === editProfileModal) {
      editProfileModal.classList.add('hidden');
    }
  });
  followersModal?.addEventListener('click', (e) => {
    if (e.target === followersModal) {
      followersModal.classList.add('hidden');
    }
  });
  followingModal?.addEventListener('click', (e) => {
    if (e.target === followingModal) {
      followingModal.classList.add('hidden');
    }
  });

  // Followers/Following stats click handlers
  document.getElementById('followerCount')?.addEventListener('click', async () => {
    const followers = userProfileData.followers || [];
    const followersList = document.getElementById('followersList');

    if (followers.length === 0) {
      followersList.innerHTML = '<p class="empty-message">No followers yet</p>';
    } else {
      followersList.innerHTML = '<div class="loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading...</div>';
      try {
        const userProfiles = [];
        for (const uid of followers) {
          const profile = await getUserProfile(uid);
          if (profile) userProfiles.push(profile);
        }
        followersList.innerHTML = userProfiles.map(user => `
          <div class="follower-item">
            <img src="${user.profilePicture || `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect fill='%23101722' width='100' height='100'/%3E%3Ctext x='50' y='55' font-size='50' text-anchor='middle' fill='%23c9f35b' font-weight='bold'%3E${initials(user.name)}%3C/text%3E%3C/svg%3E`}" alt="${user.name}" class="follower-avatar" loading="lazy" decoding="async">
            <div class="follower-info">
              <a href="user-profile.html?uid=${user.id}" class="follower-name">${escapeHtml(user.name || 'Member')}</a>
              <p class="follower-username">@${escapeHtml(user.username || 'user')}</p>
            </div>
          </div>
        `).join('');
      } catch (error) {
        console.error('Error loading followers:', error);
        followersList.innerHTML = '<p class="error-message">Failed to load followers</p>';
      }
    }
    followersModal.classList.remove('hidden');
  });

  document.getElementById('followingCount')?.addEventListener('click', async () => {
    const following = userProfileData.following || [];
    const followingList = document.getElementById('followingList');

    if (following.length === 0) {
      followingList.innerHTML = '<p class="empty-message">Not following anyone yet</p>';
    } else {
      followingList.innerHTML = '<div class="loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading...</div>';
      try {
        const userProfiles = [];
        for (const uid of following) {
          const profile = await getUserProfile(uid);
          if (profile) userProfiles.push(profile);
        }
        followingList.innerHTML = userProfiles.map(user => `
          <div class="follower-item">
            <img src="${user.profilePicture || `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect fill='%23101722' width='100' height='100'/%3E%3Ctext x='50' y='55' font-size='50' text-anchor='middle' fill='%23c9f35b' font-weight='bold'%3E${initials(user.name)}%3C/text%3E%3C/svg%3E`}" alt="${user.name}" class="follower-avatar" loading="lazy" decoding="async">
            <div class="follower-info">
              <a href="user-profile.html?uid=${user.id}" class="follower-name">${escapeHtml(user.name || 'Member')}</a>
              <p class="follower-username">@${escapeHtml(user.username || 'user')}</p>
            </div>
          </div>
        `).join('');
      } catch (error) {
        console.error('Error loading following:', error);
        followingList.innerHTML = '<p class="error-message">Failed to load following</p>';
      }
    }
    followingModal.classList.remove('hidden');
  });
}

async function init() {
  // Get userId from URL
  const params = new URLSearchParams(window.location.search);
  viewingUserId = params.get('id') || params.get('uid');

  if (!viewingUserId) {
    if (auth.currentUser) {
      viewingUserId = auth.currentUser.uid;
    } else {
      profileLoading.innerHTML = '<i class="fa-solid fa-user-lock"></i><p>Sign in to view your profile.</p><button class="profile-action-btn edit-btn" id="profileSignInBtn" type="button">Sign in</button>';
      document.getElementById('profileSignInBtn')?.addEventListener('click', () => redirectToAuthPrompt('Sign in to view your profile.'));
      return;
    }
  }

  userProfileData = await getUserProfile(viewingUserId);

  if (!userProfileData) {
    profileLoading.innerHTML = '<p>User profile not found</p>';
    return;
  }

  await renderUserProfile();
  setupTabs();
  setupModals();
}

if (!authObserverStarted) {
  authObserverStarted = true;
  observeAuthState(user => {
    currentUser = user;
    if (user && !viewingUserId) init().catch(error => console.error('Error loading own profile:', error));
  });
}

init().catch(error => {
  console.error('Error loading profile:', error);
  profileLoading.innerHTML = '<p>Error loading profile. Try again.</p>';
});
