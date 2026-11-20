const cloud = require('wx-server-sdk');
const { recalculateUserAchievements } = require('./achievement');
const { recalculateUserAlbumStats } = require('./album-stats');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const wxContext = cloud.getWXContext();
  const now = Date.now();
  const status = event.status || 'finished';
  const walkId = event.id || event.walkId || '';

  const payload = {
    userId: wxContext.OPENID,
    themeTitle: event.themeSnapshot.title,
    themeSnapshot: event.themeSnapshot,
    locationName: event.locationName || '当前位置',
    locationContext: event.locationContext || '',
    locationAddress: event.locationAddress || '',
    latitude: event.latitude !== undefined ? event.latitude : null,
    longitude: event.longitude !== undefined ? event.longitude : null,
    routePoints: event.routePoints || [],
    missionsCompleted: event.missionsCompleted || [],
    missionReviews: event.missionReviews || {},
    missionAssetMap: event.missionAssetMap || {},
    photoList: event.photoList || [],
    videoList: event.videoList || [],
    audioList: event.audioList || [],
    coverImage: (event.photoList || [])[0] || '',
    noteText: event.noteText || '',
    trackStartedAt: event.trackStartedAt || null,
    trackStoppedAt: event.trackStoppedAt || null,
    routeStats: event.routeStats || {
      durationMs: 0,
      pointCount: Array.isArray(event.routePoints) ? event.routePoints.length : 0,
      distanceMeters: 0,
    },
    isPublic: !!event.isPublic,
    walkMode: event.walkMode || 'pure',
    generationSource: event.generationSource || 'unknown',
    season: event.season || '',
    generationContext: event.generationContext || {},
    startedAt: event.startedAt || event.trackStartedAt || now,
    endedAt: status === 'finished' ? (event.endedAt || event.trackStoppedAt || now) : null,
    status,
    updatedAt: now,
  };

  // 用 where 查询而不是 doc().get()：doc().get() 在文档不存在时会直接抛错，
  // 导致「草稿里的 walkId 已失效」直接被包装成 -504002 云函数调用失败，用户只看到“保存失败”。
  const existing = walkId
    ? ((await db.collection('walkRecords').where({ _id: walkId }).limit(1).get()).data || [])[0]
    : null;

  if (walkId && existing) {
    if (existing.userId !== wxContext.OPENID) {
      throw new Error('permission_denied');
    }

    await db.collection('walkRecords').doc(walkId).update({
      data: {
        ...payload,
        createdAt: existing.createdAt || now,
        startedAt: existing.startedAt || payload.startedAt,
        endedAt: status === 'finished' ? payload.endedAt : null,
      },
    });
    const updatedDoc = await db.collection('walkRecords').doc(walkId).get();
    const achievementPromise = status === 'finished'
      ? recalculateUserAchievements({
          db,
          _,
          openid: wxContext.OPENID,
        })
      : Promise.resolve(null);
    const [achievementState, albumStats] = await Promise.all([
      achievementPromise,
      recalculateUserAlbumStats({ db, _, openid: wxContext.OPENID }),
    ]);
    return { ok: true, id: walkId, walk: updatedDoc.data, achievements: achievementState, albumStats };
  }

  // walkId 为空，或草稿指向的记录已不存在（记录被删、旧预览 id、切换过环境）：
  // 降级为新增，保证用户这次漫步仍然能存下来。
  payload.createdAt = now;
  const result = await db.collection('walkRecords').add({ data: payload });
  const createdDoc = await db.collection('walkRecords').doc(result._id).get();
  const achievementPromise = status === 'finished'
    ? recalculateUserAchievements({
        db,
        _,
        openid: wxContext.OPENID,
      })
    : Promise.resolve(null);
  const [achievementState, albumStats] = await Promise.all([
    achievementPromise,
    recalculateUserAlbumStats({ db, _, openid: wxContext.OPENID }),
  ]);
  return { ok: true, id: result._id, walk: createdDoc.data, achievements: achievementState, albumStats };
};
