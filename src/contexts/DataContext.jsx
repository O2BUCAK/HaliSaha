import React, { createContext, useState, useEffect, useContext } from 'react';
import { useAuth } from './AuthContext';
import { db } from '../firebase';
import {
    collection,
    addDoc,
    setDoc,
    query,
    where,
    onSnapshot,
    doc,
    updateDoc,
    arrayUnion,
    arrayRemove,
    getDocs,
    getDoc,
    deleteDoc,
    deleteField,
    serverTimestamp
} from 'firebase/firestore';
import { toTitleCase, stripSenSuffix } from '../utils';

const DataContext = createContext();

export const useData = () => useContext(DataContext);

export const DataProvider = ({ children }) => {
    const { currentUser } = useAuth();
    const [groups, setGroups] = useState([]);
    const [matches, setMatches] = useState([]);
    const [invitations, setInvitations] = useState([]);
    // const [joinRequests, setJoinRequests] = useState([]); // New state for admin view
    const [_loading, setLoading] = useState(true);

    // Subscribe to user's groups
    useEffect(() => {
        if (!currentUser) {
            setGroups([]);
            setMatches([]);
            setLoading(false);
            return;
        }

        const groupsRef = collection(db, 'groups');
        const q = query(groupsRef, where("members", "array-contains", currentUser.uid || currentUser.id));

        const unsubscribeGroups = onSnapshot(q, (snapshot) => {
            const groupsData = snapshot.docs
                .filter(docSnap => {
                    const isTest = docSnap.id === 'j5ZXlHgVs0xi57KTJ75E' || 
                        (docSnap.data().name && docSnap.data().name.trim().toLowerCase() === 'halısah test grubu');
                    if (isTest) {
                        deleteDoc(doc(db, 'groups', docSnap.id)).catch(e => console.warn('Test group cleanup notice:', e));
                        return false;
                    }
                    return true;
                })
                .map(doc => ({
                    id: doc.id,
                    ...doc.data()
                }));
            setGroups(groupsData);
            setLoading(false);
        });

        return () => unsubscribeGroups();
    }, [currentUser]);

    // Active cleanup for test group and test matches if present
    useEffect(() => {
        if (!currentUser) return;
        const cleanupTestArtifacts = async () => {
            const testMatchIds = ['YUqg4XB5mulZuC4GFTcR', 'pwBj8lhsKu7UYbK80tBY'];
            for (const mId of testMatchIds) {
                try {
                    await deleteDoc(doc(db, 'matches', mId));
                } catch {
                    // ignore if already deleted
                }
            }
            try {
                await deleteDoc(doc(db, 'groups', 'j5ZXlHgVs0xi57KTJ75E'));
            } catch {
                // ignore if already deleted
            }
        };
        cleanupTestArtifacts();
    }, [currentUser]);

    // Subscribe to user's invitations
    useEffect(() => {
        if (!currentUser) {
            setInvitations([]);
            return;
        }

        const invitationsRef = collection(db, 'invitations');
        const q = query(
            invitationsRef,
            where("email", "==", currentUser.email),
            where("status", "==", "pending")
        );

        const unsubscribeInvitations = onSnapshot(q, (snapshot) => {
            const invitationsData = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));
            setInvitations(invitationsData);
        });

        return () => unsubscribeInvitations();
    }, [currentUser]);

    // Subscribe to matches for the groups the user is in
    useEffect(() => {
        if (groups.length === 0) {
            setMatches([]);
            return;
        }

        const groupIds = groups.map(g => g.id).filter(id => id !== 'j5ZXlHgVs0xi57KTJ75E');
        if (groupIds.length === 0) {
            setMatches([]);
            return;
        }

        let unsubscribeMatches = () => { };

        const processMatchDocs = (snapshot) => {
            const matchesData = snapshot.docs
                .filter(docSnap => {
                    const isTestMatch = docSnap.id === 'YUqg4XB5mulZuC4GFTcR' || 
                        docSnap.id === 'pwBj8lhsKu7UYbK80tBY' || 
                        docSnap.data().groupId === 'j5ZXlHgVs0xi57KTJ75E';
                    if (isTestMatch) {
                        deleteDoc(doc(db, 'matches', docSnap.id)).catch(e => console.warn('Test match cleanup notice:', e));
                        return false;
                    }
                    return true;
                })
                .map(doc => ({
                    id: doc.id,
                    ...doc.data()
                }));
            setMatches(matchesData);
        };

        if (groupIds.length > 0 && groupIds.length <= 10) {
            const matchesRef = collection(db, 'matches');
            const q = query(matchesRef, where("groupId", "in", groupIds));
            unsubscribeMatches = onSnapshot(q, processMatchDocs);
        } else if (groupIds.length > 10) {
            const matchesRef = collection(db, 'matches');
            const q = query(matchesRef, where("groupId", "in", groupIds.slice(0, 10)));
            unsubscribeMatches = onSnapshot(q, processMatchDocs);
        }

        return () => unsubscribeMatches();
    }, [groups]);

    const createGroup = async (name) => {
        if (!currentUser) return;

        const newGroup = {
            name,
            createdBy: currentUser.uid || currentUser.id,
            members: [currentUser.uid || currentUser.id],
            admins: [currentUser.uid || currentUser.id],
            guestPlayers: [],
            joinCode: Math.random().toString(36).substring(2, 8).toUpperCase(),
            activeSeasonId: null,
            seasons: [],
            createdAt: serverTimestamp()
        };

        try {
            const docRef = await addDoc(collection(db, 'groups'), newGroup);
            return { ...newGroup, id: docRef.id };
        } catch (error) {
            console.error("Error creating group:", error);
            throw error;
        }
    };

    const joinGroup = async (code) => {
        if (!currentUser) return { success: false, error: 'Not logged in' };

        try {
            const groupsRef = collection(db, 'groups');
            const q = query(groupsRef, where("joinCode", "==", code));
            const querySnapshot = await getDocs(q);

            if (querySnapshot.empty) {
                return { success: false, error: 'Geçersiz kod' };
            }

            const groupDoc = querySnapshot.docs[0];
            const groupData = groupDoc.data();

            if (groupData.members.includes(currentUser.uid || currentUser.id)) {
                return { success: false, error: 'Zaten üyesiniz' };
            }

            await updateDoc(doc(db, 'groups', groupDoc.id), {
                members: arrayUnion(currentUser.uid || currentUser.id)
            });

            return { success: true, group: { id: groupDoc.id, ...groupData } };
        } catch (error) {
            console.error("Error joining group:", error);
            return { success: false, error: 'Bir hata oluştu' };
        }
    };

    const addGuestMember = async (groupId, guestName) => {
        try {
            const group = groups.find(g => g.id === groupId);
            const formattedGuestName = toTitleCase(guestName.trim().replace(/\s+/g, ' '));

            if (group && group.guestPlayers) {
                const exists = group.guestPlayers.some(p =>
                    p.name.trim().toLowerCase().replace(/\s+/g, ' ') === formattedGuestName.toLowerCase()
                );
                if (exists) {
                    return { success: false, error: 'Bu isimde bir misafir oyuncu zaten var.' };
                }
            }

            const guestId = `guest_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
            const newGuest = { id: guestId, name: formattedGuestName };

            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                guestPlayers: arrayUnion(newGuest)
            });

            return { success: true, guest: newGuest };
        } catch (error) {
            console.error("Error adding guest:", error);
            return { success: false, error: 'Bir hata oluştu.' };
        }
    };

    const cleanupGuestDuplicates = async (groupId) => {
        try {
            const groupRef = doc(db, 'groups', groupId);
            const groupSnap = await getDoc(groupRef);
            if (!groupSnap.exists()) return { success: false, error: 'Grup bulunamadı.' };
            const groupData = groupSnap.data();

            // 1. Fetch ALL matches for this group to find all guest appearances
            const matchesRef = collection(db, 'matches');
            const matchesQ = query(matchesRef, where("groupId", "==", groupId));
            const matchesSnap = await getDocs(matchesQ);

            // 2. Build a map of Name -> [IDs] from both Group List and Match History
            // We trust the Group List as the primary source for "Current" IDs, but history might have orphans.
            const nameToIds = new Map(); // "can deveci" -> Set(id1, id2)
            const idToName = new Map();  // id1 -> "Can Deveci"
            const idToFullObj = new Map();

            // Helper to normalize
            const normalize = (name) => name ? name.trim().toLowerCase().replace(/\s+/g, ' ') : '';

            // Scan Group List
            (groupData.guestPlayers || []).forEach(p => {
                const norm = normalize(p.name);
                if (!norm) return;
                if (!nameToIds.has(norm)) nameToIds.set(norm, new Set());
                nameToIds.get(norm).add(p.id);
                idToName.set(p.id, p.name); // Keep original casing preference
                idToFullObj.set(p.id, p);
            });

            // Scan Matches for any "guest_" IDs that might not be in the list or are duplicates
            matchesSnap.docs.forEach(doc => {
                const m = doc.data();
                const players = [...(m.teamA || []), ...(m.teamB || [])];
                players.forEach(p => {
                    if (p.id && typeof p.id === 'string' && p.id.startsWith('guest_')) {
                        const norm = normalize(p.name);
                        if (!norm) return;
                        if (!nameToIds.has(norm)) nameToIds.set(norm, new Set());
                        nameToIds.get(norm).add(p.id);

                        // If we don't have a name/obj from group list, use this one
                        if (!idToName.has(p.id)) {
                            idToName.set(p.id, p.name);
                            idToFullObj.set(p.id, p);
                        }
                    }
                });
            });

            let totalMerged = 0;
            const batchPromises = [];

            // 3. Process each Name Group
            for (const [_normName, idsSet] of nameToIds.entries()) {
                if (idsSet.size >= 1) { // Process even if single ID to fix intra-match duplicates
                    const ids = Array.from(idsSet);
                    // Master ID: Prefer the one that is in `groupData.guestPlayers` if possible.
                    // If multiple are in group list, pick the first one.
                    const currentGroupGuestIds = new Set((groupData.guestPlayers || []).map(g => g.id));

                    let masterId = ids.find(id => currentGroupGuestIds.has(id));
                    if (!masterId) masterId = ids[0]; // Fallback to first found

                    const masterName = idToName.get(masterId); // Best casing
                    const idsToRemove = ids.filter(id => id !== masterId);

                    if (idsToRemove.length > 0) {
                        totalMerged += idsToRemove.length;
                    }

                    // A. Update Matches
                    matchesSnap.docs.forEach(mDoc => {
                        const mData = mDoc.data();
                        let needsUpdate = false;
                        const updatePayload = {};

                        // Helper to merge players in a team array
                        const mergeTeam = (team) => {
                            if (!team) return team;
                            // Check if this team has any of the IDs to remove OR the master ID
                            const hasTarget = team.some(p => idsSet.has(p.id));
                            if (!hasTarget) return team;

                            // We must reconstruct the team. 
                            // 1. Filter out all instances of the group (master + toRemove)
                            // 2. Add ONE instance of Master (if any of them were present)

                            const validPlayers = team.filter(p => !idsSet.has(p.id));
                            const anyDuplicatePresent = team.some(p => idsSet.has(p.id));
                            // Special case: Is he a goalkeeper in ANY of the instances?
                            const wasGoalkeeper = team.some(p => idsSet.has(p.id) && p.isGoalkeeper);

                            if (anyDuplicatePresent) {
                                // Add Master back
                                const masterObj = {
                                    ...idToFullObj.get(masterId),
                                    name: masterName,
                                    id: masterId,
                                    isGoalkeeper: wasGoalkeeper
                                };
                                validPlayers.push(masterObj);
                                return validPlayers;
                            }
                            return team;
                        };

                        const newTeamA = mergeTeam(mData.teamA);
                        const newTeamB = mergeTeam(mData.teamB);

                        if (JSON.stringify(newTeamA) !== JSON.stringify(mData.teamA)) {
                            updatePayload.teamA = newTeamA;
                            needsUpdate = true;
                        }
                        if (JSON.stringify(newTeamB) !== JSON.stringify(mData.teamB)) {
                            updatePayload.teamB = newTeamB;
                            needsUpdate = true;
                        }

                        // Stats Merge
                        if (mData.stats) {
                            const newStats = { ...mData.stats };
                            let statsChanged = false;

                            // Check if we have stats to merge
                            const duplicatesWithStats = idsToRemove.filter(id => newStats[id]);

                            if (duplicatesWithStats.length > 0) {
                                if (!newStats[masterId]) {
                                    newStats[masterId] = { goals: 0, assists: 0, saves: 0 };
                                }

                                duplicatesWithStats.forEach(dupId => {
                                    newStats[masterId].goals = (newStats[masterId].goals || 0) + (newStats[dupId].goals || 0);
                                    newStats[masterId].assists = (newStats[masterId].assists || 0) + (newStats[dupId].assists || 0);
                                    newStats[masterId].saves = (newStats[masterId].saves || 0) + (newStats[dupId].saves || 0);
                                    delete newStats[dupId];
                                });
                                statsChanged = true;
                            }

                            if (statsChanged) {
                                updatePayload.stats = newStats;
                                needsUpdate = true;
                            }
                        }

                        // Ratings Merge - similar logic
                        if (mData.ratings) {
                            // Complex to merge ratings (votes). We can merge the objects {voterId: score}.
                            // If same voter voted for both (unlikely), take max or latest? Let's take duplicate's vote overwriting master.
                            const newRatings = { ...mData.ratings };
                            let ratingsChanged = false;

                            const duplicatesWithRatings = idsToRemove.filter(id => newRatings[id]);
                            if (duplicatesWithRatings.length > 0) {
                                if (!newRatings[masterId]) newRatings[masterId] = {};

                                duplicatesWithRatings.forEach(dupId => {
                                    newRatings[masterId] = { ...newRatings[masterId], ...newRatings[dupId] };
                                    delete newRatings[dupId];
                                });
                                ratingsChanged = true;
                            }

                            if (ratingsChanged) {
                                updatePayload.ratings = newRatings;
                                needsUpdate = true;
                            }
                        }

                        if (needsUpdate) {
                            batchPromises.push(updateDoc(doc(db, 'matches', mDoc.id), updatePayload));
                        }
                    });

                    // B. Update Group List (Remove duplicates from the array)
                    // We need to act on the LATEST group data, but we can just filter the current list we fetched.
                    // But wait, we iterate on `nameToIds`. We should do one final update to Group.
                }
            }

            if (totalMerged === 0) return { success: true, count: 0 };

            await Promise.all(batchPromises);

            // 4. Final Group Update: Re-read group to be safe or just filter the one we have?
            // Safer to just filter 'groupData.guestPlayers' to only include Master IDs for names we processed, 
            // and merge any others. 
            // Actually simpler: Just filter the `guestPlayers` array.
            // For every group of IDs in nameToIds, we only strictly keep the MasterID in the guest list.

            const mastersToKeep = new Set();
            for (const [_, idsSet] of nameToIds.entries()) {
                const ids = Array.from(idsSet);
                // logic repeated from above to deterministic
                const currentGroupGuestIds = new Set((groupData.guestPlayers || []).map(g => g.id));
                let masterId = ids.find(id => currentGroupGuestIds.has(id));
                if (!masterId) masterId = ids[0];
                mastersToKeep.add(masterId);
            }

            // The new guest list should ONLY contain people who were already in the group list,
            // but filtered to be the master version.
            const newGuestPlayers = (groupData.guestPlayers || []).filter(p => mastersToKeep.has(p.id));

            await updateDoc(groupRef, { guestPlayers: newGuestPlayers });

            return { success: true, count: totalMerged };
        } catch (error) {
            console.error("Error cleaning matches:", error);
            return { success: false, error: 'Temizleme sırasında hata oluştu.' };
        }
    };

    const removeGuestMember = async (groupId, guestId) => {
        try {
            const group = groups.find(g => g.id === groupId);
            if (!group) return { success: false, error: 'Grup bulunamadı' };

            const updatedGuests = (group.guestPlayers || []).filter(p => p.id !== guestId);

            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                guestPlayers: updatedGuests
            });

            return { success: true };
        } catch (error) {
            console.error("Error removing guest:", error);
            return { success: false, error: 'Bir hata oluştu.' };
        }
    };

    const mergeGuestToUser = async (groupId, guestId, targetUserId) => {
        try {
            // 1. Get User Details to get the new name
            const userDoc = await getDoc(doc(db, 'users', targetUserId));
            if (!userDoc.exists()) return { success: false, error: 'Kullanıcı bulunamadı.' };
            const userData = userDoc.data();
            const newName = userData.name || userData.nickname; // Prefer name (Name Surname)

            // 2. Fetch Group to remove guest
            const groupRef = doc(db, 'groups', groupId);
            const groupSnap = await getDoc(groupRef);
            if (!groupSnap.exists()) return { success: false, error: 'Grup bulunamadı.' };
            const groupData = groupSnap.data();

            const updatedGuests = (groupData.guestPlayers || []).filter(g => g.id !== guestId);

            // 3. Update all matches
            const matchesRef = collection(db, 'matches');
            const matchesQ = query(matchesRef, where("groupId", "==", groupId));
            const matchesSnap = await getDocs(matchesQ);

            const batchPromises = matchesSnap.docs.map(async (mDoc) => {
                const matchData = mDoc.data();
                let needsUpdate = false;
                const updatePayload = {};

                // Update Team A
                if (matchData.teamA && matchData.teamA.some(p => p.id === guestId)) {
                    updatePayload.teamA = matchData.teamA.map(p => p.id === guestId ? { ...p, id: targetUserId, name: newName } : p);
                    needsUpdate = true;
                }
                // Update Team B
                if (matchData.teamB && matchData.teamB.some(p => p.id === guestId)) {
                    updatePayload.teamB = matchData.teamB.map(p => p.id === guestId ? { ...p, id: targetUserId, name: newName } : p);
                    needsUpdate = true;
                }

                // Update Stats
                if (matchData.stats && matchData.stats[guestId]) {
                    const newStats = { ...matchData.stats };
                    // If target user already has stats in this match (unlikely but possible), merge them? 
                    // For now, assuming distinct.
                    newStats[targetUserId] = newStats[guestId];
                    delete newStats[guestId];
                    updatePayload.stats = newStats;
                    needsUpdate = true;
                }

                // Update Ratings
                if (matchData.ratings && matchData.ratings[guestId]) {
                    const newRatings = { ...matchData.ratings };
                    // Merge votes from guest to target user
                    // If target user already has votes (duplicate scenario), merge them
                    newRatings[targetUserId] = {
                        ...(newRatings[guestId] || {}),
                        ...(newRatings[targetUserId] || {})
                    };
                    delete newRatings[guestId];
                    updatePayload.ratings = newRatings;
                    needsUpdate = true;
                }

                if (needsUpdate) {
                    return updateDoc(doc(db, 'matches', mDoc.id), updatePayload);
                }
            });

            await Promise.all(batchPromises);

            // 4. Update Group
            await updateDoc(groupRef, {
                guestPlayers: updatedGuests
            });

            return { success: true };
        } catch (error) {
            console.error("Error merging guest:", error);
            return { success: false, error: 'Eşleştirme sırasında hata oluştu.' };
        }
    };

    const givePlayerRating = async (matchId, targetPlayerId, score) => {
        try {
            if (!currentUser) return { success: false, error: 'Giriş yapmalısınız.' };
            const voterId = String(currentUser.uid || currentUser.id);

            if (String(targetPlayerId) === voterId) {
                return { success: false, error: 'Kendinize puan veremezsiniz.' };
            }

            const matchRef = doc(db, 'matches', matchId);
            const updateKey = `ratings.${targetPlayerId}.${voterId}`;

            const parsedScore = parseInt(score, 10);
            const isRemoving = score === '' || score === null || score === undefined || isNaN(parsedScore);

            if (isRemoving) {
                try {
                    await updateDoc(matchRef, {
                        [updateKey]: deleteField()
                    });
                } catch {
                    const snap = await getDoc(matchRef);
                    if (snap.exists()) {
                        const mData = snap.data();
                        const currentRatings = { ...(mData.ratings || {}) };
                        if (currentRatings[targetPlayerId]) {
                            const pRatings = { ...currentRatings[targetPlayerId] };
                            delete pRatings[voterId];
                            currentRatings[targetPlayerId] = pRatings;
                            await updateDoc(matchRef, { ratings: currentRatings });
                        }
                    }
                }
            } else {
                const finalScore = Math.max(1, Math.min(10, parsedScore));
                try {
                    await updateDoc(matchRef, {
                        [updateKey]: finalScore
                    });
                } catch (updateErr) {
                    // Fallback if ratings map does not exist yet on document
                    const snap = await getDoc(matchRef);
                    if (snap.exists()) {
                        const mData = snap.data();
                        const currentRatings = { ...(mData.ratings || {}) };
                        currentRatings[targetPlayerId] = {
                            ...(currentRatings[targetPlayerId] || {}),
                            [voterId]: finalScore
                        };
                        await updateDoc(matchRef, { ratings: currentRatings });
                    } else {
                        throw updateErr;
                    }
                }
            }

            // Optimistically update local matches state if present
            setMatches(prevMatches => prevMatches.map(m => {
                if (m.id !== matchId) return m;
                const matchRatings = { ...(m.ratings || {}) };
                const playerRatings = { ...(matchRatings[targetPlayerId] || {}) };
                if (isRemoving) {
                    delete playerRatings[voterId];
                } else {
                    playerRatings[voterId] = Math.max(1, Math.min(10, parsedScore));
                }
                matchRatings[targetPlayerId] = playerRatings;
                return { ...m, ratings: matchRatings };
            }));

            return { success: true };
        } catch (error) {
            console.error("Error giving rating:", error);
            const errMsg = error?.code === 'permission-denied'
                ? 'Puan vermek için yetkiniz bulunmuyor veya oturumunuz geçersiz.'
                : (error?.message || 'Puan verilirken hata oluştu.');
            return { success: false, error: errMsg };
        }
    };



    const removeMember = async (groupId, memberId) => {
        try {
            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                members: arrayRemove(memberId),
                admins: arrayRemove(memberId) // Also remove from admins if they leave
            });
            return { success: true };
        } catch (error) {
            console.error("Error removing member:", error);
            return { success: false, error: 'Bir hata oluştu.' };
        }
    };

    const addAdmin = async (groupId, memberId) => {
        try {
            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                admins: arrayUnion(memberId)
            });
            return { success: true };
        } catch (error) {
            console.error("Error adding admin:", error);
            return { success: false, error: 'Bir hata oluştu.' };
        }
    };

    const removeAdmin = async (groupId, memberId) => {
        try {
            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                admins: arrayRemove(memberId)
            });
            return { success: true };
        } catch (error) {
            console.error("Error removing admin:", error);
            return { success: false, error: 'Bir hata oluştu.' };
        }
    };

    const getUsersDetails = async (userIds) => {
        if (!userIds || userIds.length === 0) return [];
        try {
            const userPromises = userIds.map(id => getDoc(doc(db, 'users', id)));
            const userSnapshots = await Promise.all(userPromises);
            return userSnapshots.map(snap => {
                const data = snap.data() || {};
                const name = toTitleCase(stripSenSuffix(data.name || data.displayName || 'Kullanıcı'));
                const nickname = data.nickname ? toTitleCase(stripSenSuffix(data.nickname)) : name;
                return {
                    id: snap.id,
                    ...data,
                    name,
                    nickname
                };
            });
        } catch (error) {
            console.error("Error fetching user details:", error);
            return [];
        }
    };

    const fetchGroup = async (groupId) => {
        try {
            const groupDoc = await getDoc(doc(db, 'groups', groupId));
            if (groupDoc.exists()) {
                return { id: groupDoc.id, ...groupDoc.data() };
            }
            return null;
        } catch (error) {
            console.error("Error fetching group:", error);
            return null;
        }
    };

    const fetchMatch = async (matchId) => {
        try {
            const matchDoc = await getDoc(doc(db, 'matches', matchId));
            if (matchDoc.exists()) {
                return { id: matchDoc.id, ...matchDoc.data() };
            }
            return null;
        } catch (error) {
            console.error("Error fetching match:", error);
            return null;
        }
    };

    const sendInvitation = async (groupId, email, guestId = null) => {
        if (!currentUser) return { success: false, error: 'Not logged in' };

        try {
            // Check if user is already a member
            const group = groups.find(g => g.id === groupId);
            // We can't easily check if the invited email is already a member ID without fetching all users,
            // but we can check if they are already invited.

            // Check for existing pending invitation
            const invitationsRef = collection(db, 'invitations');
            const q = query(
                invitationsRef,
                where("groupId", "==", groupId),
                where("email", "==", email),
                where("status", "==", "pending")
            );
            const existingInvites = await getDocs(q);

            if (!existingInvites.empty) {
                return { success: false, error: 'Bu kullanıcı zaten davet edilmiş.' };
            }

            const newInvitation = {
                groupId,
                groupName: group?.name || 'Unknown Group',
                email,
                guestId, // Store linked guest ID
                invitedBy: currentUser.uid || currentUser.id,
                invitedByName: currentUser.name || currentUser.displayName || 'Bir kullanıcı',
                status: 'pending',
                createdAt: serverTimestamp()
            };

            await addDoc(collection(db, 'invitations'), newInvitation);
            return { success: true };
        } catch (error) {
            console.error("Error sending invitation:", error);
            return { success: false, error: 'Davet gönderilemedi.' };
        }
    };

    const acceptInvitation = async (invitationId) => {
        if (!currentUser) return;

        try {
            const invitationRef = doc(db, 'invitations', invitationId);
            // Fetch invitation to get details (guestId etc)
            const invitationSnap = await getDoc(invitationRef);
            if (!invitationSnap.exists()) return { success: false, error: 'Davet bulunamadı.' };

            const invData = invitationSnap.data();

            // 1. Update invitation status
            await updateDoc(invitationRef, { status: 'accepted' });

            // 2. Add user to group
            const groupId = invData.groupId;
            const groupRef = doc(db, 'groups', groupId);

            // Prepare updates
            const updates = {
                members: arrayUnion(currentUser.uid || currentUser.id)
            };

            // 3. Handle Guest Merging if guestId exists
            if (invData.guestId) {
                // Remove from guestPlayers
                // We need to read the group to filter the array locally or use arrayRemove (requires exact object match)
                // Since guestPlayers is array of objects {id, name}, we need to find the object to remove it via arrayRemove
                // OR just read, filter, update. Read-modify-write is safer here.
                const groupSnap = await getDoc(groupRef);
                if (groupSnap.exists()) {
                    const groupData = groupSnap.data();
                    const updatedGuests = (groupData.guestPlayers || []).filter(g => g.id !== invData.guestId);
                    updates.guestPlayers = updatedGuests;

                    // Also update all historical matches!
                    // This is heavy, but necessary. 
                    const matchesRef = collection(db, 'matches');
                    const matchesQ = query(matchesRef, where("groupId", "==", groupId));
                    const matchesSnap = await getDocs(matchesQ);

                    const batchPromises = matchesSnap.docs.map(async (mDoc) => {
                        const matchData = mDoc.data();
                        let needsUpdate = false;
                        const updatePayload = {};

                        // Update Team A
                        if (matchData.teamA && matchData.teamA.some(p => p.id === invData.guestId)) {
                            updatePayload.teamA = matchData.teamA.map(p => p.id === invData.guestId ? { ...p, id: currentUser.uid || currentUser.id, name: currentUser.name } : p);
                            needsUpdate = true;
                        }
                        // Update Team B
                        if (matchData.teamB && matchData.teamB.some(p => p.id === invData.guestId)) {
                            updatePayload.teamB = matchData.teamB.map(p => p.id === invData.guestId ? { ...p, id: currentUser.uid || currentUser.id, name: currentUser.name } : p);
                            needsUpdate = true;
                        }

                        // Update Stats
                        if (matchData.stats && matchData.stats[invData.guestId]) {
                            const newStats = { ...matchData.stats };
                            newStats[currentUser.uid || currentUser.id] = newStats[invData.guestId];
                            delete newStats[invData.guestId];
                            updatePayload.stats = newStats;
                            needsUpdate = true;
                        }

                        if (needsUpdate) {
                            return updateDoc(doc(db, 'matches', mDoc.id), updatePayload);
                        }
                    });

                    await Promise.all(batchPromises);
                }
            }

            await updateDoc(groupRef, updates);

            return { success: true };
        } catch (error) {
            console.error("Error accepting invitation:", error);
            return { success: false, error: 'İşlem başarısız.' };
        }
    };

    const rejectInvitation = async (invitationId) => {
        try {
            const invitationRef = doc(db, 'invitations', invitationId);
            await updateDoc(invitationRef, { status: 'rejected' });
            return { success: true };
        } catch (error) {
            console.error("Error rejecting invitation:", error);
            return { success: false, error: 'İşlem başarısız.' };
        }
    };

    const sendJoinRequest = async (groupId) => {
        if (!currentUser) return { success: false, error: 'Not logged in' };
        try {
            // Check if request exists
            const requestsRef = collection(db, 'joinRequests');
            const q = query(requestsRef, where("groupId", "==", groupId), where("userId", "==", currentUser.uid || currentUser.id), where("status", "==", "pending"));
            const existing = await getDocs(q);
            if (!existing.empty) return { success: false, error: 'Zaten beklemede bir isteğiniz var.' };

            await addDoc(collection(db, 'joinRequests'), {
                groupId,
                userId: currentUser.uid || currentUser.id,
                userName: currentUser.name || currentUser.displayName,
                userEmail: currentUser.email,
                status: 'pending',
                createdAt: serverTimestamp()
            });
            return { success: true };
        } catch (error) {
            console.error("Error sending join request:", error);
            return { success: false, error: 'İstek gönderilemedi.' };
        }
    };

    const getJoinRequests = async (groupId) => {
        try {
            const requestsRef = collection(db, 'joinRequests');
            const q = query(requestsRef, where("groupId", "==", groupId), where("status", "==", "pending"));
            const snapshot = await getDocs(q);
            return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        } catch (error) {
            console.error("Error getting join requests:", error);
            return [];
        }
    };

    const respondToJoinRequest = async (requestId, status, groupId, userId) => {
        try {
            const requestRef = doc(db, 'joinRequests', requestId);
            await updateDoc(requestRef, { status });

            if (status === 'approved') {
                const groupRef = doc(db, 'groups', groupId);
                await updateDoc(groupRef, {
                    members: arrayUnion(userId)
                });
            }
            return { success: true };
        } catch (error) {
            console.error("Error responding to request:", error);
            return { success: false, error: 'İşlem başarısız.' };
        }
    };

    const createMatch = async (groupId, date, venue, teamA, teamB, teamAName = 'Takım A', teamBName = 'Takım B', teamAColor = '#2563eb', teamBColor = '#dc2626', venueDetails = {}) => {
        const group = groups.find(g => g.id === groupId);
        const seasonId = group?.activeSeasonId || null;

        const cleanTeamA = (teamA || []).map(p => ({
            ...p,
            name: toTitleCase(stripSenSuffix(p.name))
        }));
        const cleanTeamB = (teamB || []).map(p => ({
            ...p,
            name: toTitleCase(stripSenSuffix(p.name))
        }));

        const newMatch = {
            groupId,
            seasonId,
            date,
            venue: venue || 'Halı Saha',
            venueAddress: venueDetails?.venueAddress || '',
            venueMapsUrl: venueDetails?.venueMapsUrl || '',
            venueCoordinates: venueDetails?.venueCoordinates || null,
            teamA: cleanTeamA,
            teamB: cleanTeamB,
            playerIds: [...new Set([...cleanTeamA, ...cleanTeamB].map(p => p?.id).filter(id => typeof id === 'string'))],
            teamAName,
            teamBName,
            teamAColor,
            teamBColor,
            status: 'scheduled',
            score: null,
            ratings: {},
            stats: {},
            createdAt: serverTimestamp()
        };

        try {
            const docRef = await addDoc(collection(db, 'matches'), newMatch);
            const created = { ...newMatch, id: docRef.id };
            setMatches(prev => [created, ...prev]);
            return created;
        } catch (error) {
            console.error("Error creating match:", error);
        }
    };

    const finishMatch = async (matchId, scoreA, scoreB, playerStats, teamA, teamB, teamAName, teamBName, videoUrls = [], matchSummary = '', teamAColor = '#2563eb', teamBColor = '#dc2626', venueData = {}) => {
        try {
            const cleanTeamA = (teamA || []).map(p => ({
                ...p,
                name: toTitleCase(stripSenSuffix(p.name))
            }));
            const cleanTeamB = (teamB || []).map(p => ({
                ...p,
                name: toTitleCase(stripSenSuffix(p.name))
            }));

            const matchRef = doc(db, 'matches', matchId);
            const updatePayload = {
                status: 'played',
                score: { a: scoreA, b: scoreB },
                stats: playerStats,
                teamA: cleanTeamA,
                teamB: cleanTeamB,
                playerIds: [...new Set([...cleanTeamA, ...cleanTeamB].map(p => p?.id).filter(id => typeof id === 'string'))],
                teamAName,
                teamBName,
                teamAColor,
                teamBColor,
                videoUrls,
                matchSummary
            };

            if (venueData?.venue) updatePayload.venue = venueData.venue;
            if (venueData?.venueAddress !== undefined) updatePayload.venueAddress = venueData.venueAddress;
            if (venueData?.venueMapsUrl !== undefined) updatePayload.venueMapsUrl = venueData.venueMapsUrl;
            if (venueData?.venueCoordinates !== undefined) updatePayload.venueCoordinates = venueData.venueCoordinates;

            await updateDoc(matchRef, updatePayload);

            setMatches(prev => prev.map(m => m.id === matchId ? { ...m, ...updatePayload } : m));
        } catch (error) {
            console.error("Error finishing match:", error);
        }
    };

    const updateMatchVenue = async (matchId, venueData = {}) => {
        try {
            const matchRef = doc(db, 'matches', matchId);
            const updatePayload = {};
            if (venueData.venue !== undefined) updatePayload.venue = venueData.venue;
            if (venueData.venueAddress !== undefined) updatePayload.venueAddress = venueData.venueAddress;
            if (venueData.venueMapsUrl !== undefined) updatePayload.venueMapsUrl = venueData.venueMapsUrl;
            if (venueData.venueCoordinates !== undefined) updatePayload.venueCoordinates = venueData.venueCoordinates;

            await updateDoc(matchRef, updatePayload);
            setMatches(prev => prev.map(m => m.id === matchId ? { ...m, ...updatePayload } : m));
            return { success: true };
        } catch (error) {
            console.error("Error updating match venue:", error);
            return { success: false, error: 'Mekan ve konum güncellenemedi.' };
        }
    };

    const updateMatchPaymentTracking = async (matchId, paymentTrackingData) => {
        try {
            const matchRef = doc(db, 'matches', matchId);
            const updatePayload = {
                paymentTracking: {
                    ...paymentTrackingData,
                    updatedAt: new Date().toISOString()
                }
            };
            await updateDoc(matchRef, updatePayload);
            setMatches(prev => prev.map(m => m.id === matchId ? { ...m, ...updatePayload } : m));
            return { success: true };
        } catch (error) {
            console.error("Error updating match payment tracking:", error);
            return { success: false, error: 'Ücret takip bilgileri güncellenemedi.' };
        }
    };

    const updateGroupFeeSettings = async (groupId, feeSettings) => {
        try {
            const groupRef = doc(db, 'groups', groupId);
            const updatePayload = {
                feeSettings: {
                    ...feeSettings,
                    updatedAt: new Date().toISOString()
                }
            };
            await updateDoc(groupRef, updatePayload);
            setGroups(prev => prev.map(g => g.id === groupId ? { ...g, ...updatePayload } : g));
            return { success: true };
        } catch (error) {
            console.error("Error updating group fee settings:", error);
            return { success: false, error: 'Grup ücret ayarları kaydedilemedi.' };
        }
    };

    const deleteMatch = async (matchId) => {
        try {
            if (!currentUser) return { success: false, error: 'Giriş yapılmalıdır.' };
            const matchRef = doc(db, 'matches', matchId);
            const matchSnap = await getDoc(matchRef);
            if (!matchSnap.exists()) {
                // Already removed from DB, clean up local state
                setMatches(prevMatches => prevMatches.filter(m => m.id !== matchId));
                return { success: true };
            }
            const matchData = { id: matchSnap.id, ...matchSnap.data() };
            
            // Check authorization: user must be admin or creator of the group, or creator of the match
            const currentUserId = String(currentUser.uid || currentUser.id);
            let group = groups.find(g => String(g.id) === String(matchData.groupId));
            if (!group && matchData.groupId) {
                try {
                    const groupSnap = await getDoc(doc(db, 'groups', matchData.groupId));
                    if (groupSnap.exists()) {
                        group = { id: groupSnap.id, ...groupSnap.data() };
                    }
                } catch (gErr) {
                    console.warn("Could not fetch group doc:", gErr);
                }
            }

            const isGroupAdmin = group && (
                String(group.createdBy) === currentUserId ||
                (Array.isArray(group.admins) && group.admins.map(String).includes(currentUserId))
            );
            const isMatchCreator = matchData && String(matchData.createdBy) === currentUserId;

            if (!isGroupAdmin && !isMatchCreator) {
                return { success: false, error: 'Bu maçı silme yetkiniz yok.' };
            }

            // Save to local emergency backup trash in localStorage
            try {
                const existingTrash = JSON.parse(localStorage.getItem('halisaha_deleted_matches') || '[]');
                const updatedTrash = [
                    { ...matchData, deletedAt: new Date().toISOString() },
                    ...existingTrash.filter(m => m.id !== matchId)
                ].slice(0, 50);
                localStorage.setItem('halisaha_deleted_matches', JSON.stringify(updatedTrash));
            } catch (err) {
                console.warn("Local trash write warning:", err);
            }

            // Soft-delete in Firestore so it can be restored completely at any time
            await updateDoc(matchRef, {
                isDeleted: true,
                deletedAt: new Date().toISOString(),
                deletedBy: currentUserId
            });

            // Update in-memory state
            setMatches(prevMatches => prevMatches.map(m => m.id === matchId ? { ...m, isDeleted: true, deletedAt: new Date().toISOString() } : m));

            return { success: true, matchData };
        } catch (error) {
            console.error("Error deleting match:", error);
            return { success: false, error: error.message || 'Maç silinirken hata oluştu.' };
        }
    };

    const restoreMatch = async (matchId) => {
        try {
            if (!currentUser) return { success: false, error: 'Giriş yapılmalıdır.' };
            const matchRef = doc(db, 'matches', matchId);
            const matchSnap = await getDoc(matchRef);

            // Case 1: Document still exists in Firestore marked as isDeleted: true
            if (matchSnap.exists()) {
                await updateDoc(matchRef, {
                    isDeleted: false,
                    restoredAt: new Date().toISOString(),
                    restoredBy: String(currentUser.uid || currentUser.id)
                });
                setMatches(prevMatches => prevMatches.map(m => m.id === matchId ? { ...m, isDeleted: false } : m));
                return { success: true };
            }

            // Case 2: Document was hard-deleted, attempt recovery from local emergency backup trash
            let cachedMatch = null;
            try {
                const trash = JSON.parse(localStorage.getItem('halisaha_deleted_matches') || '[]');
                cachedMatch = trash.find(m => m.id === matchId);
            } catch (e) {
                console.warn("Could not read local backup trash:", e);
            }

            if (cachedMatch) {
                const { id: _ignore, ...restoreData } = cachedMatch;
                restoreData.isDeleted = false;
                restoreData.restoredAt = new Date().toISOString();
                restoreData.restoredBy = String(currentUser.uid || currentUser.id);

                await setDoc(matchRef, restoreData);
                setMatches(prev => [...prev.filter(m => m.id !== matchId), { id: matchId, ...restoreData }]);
                return { success: true };
            }

            return { success: false, error: 'Kurtarılacak maç verisi bulunamadı.' };
        } catch (error) {
            console.error("Error restoring match:", error);
            return { success: false, error: error.message || 'Maç geri yüklenirken hata oluştu.' };
        }
    };

    const permanentDeleteMatch = async (matchId) => {
        try {
            if (!currentUser) return { success: false, error: 'Giriş yapılmalıdır.' };
            const matchRef = doc(db, 'matches', matchId);
            await deleteDoc(matchRef);
            setMatches(prevMatches => prevMatches.filter(m => m.id !== matchId));

            try {
                const trash = JSON.parse(localStorage.getItem('halisaha_deleted_matches') || '[]');
                localStorage.setItem('halisaha_deleted_matches', JSON.stringify(trash.filter(m => m.id !== matchId)));
            } catch (e) {
                console.warn(e);
            }
            return { success: true };
        } catch (error) {
            console.error("Error permanently deleting match:", error);
            return { success: false, error: error.message || 'Kalıcı silme sırasında hata oluştu.' };
        }
    };

    const deleteGroup = async (groupId) => {
        try {
            if (!currentUser) return { success: false, error: 'Giriş yapılmalıdır.' };
            const currentUserId = String(currentUser.uid || currentUser.id);

            const groupRef = doc(db, 'groups', groupId);
            const groupSnap = await getDoc(groupRef);

            if (groupSnap.exists()) {
                const groupData = groupSnap.data();
                const isCreator = String(groupData.createdBy) === currentUserId;
                const isAdmin = Array.isArray(groupData.admins) && groupData.admins.map(String).includes(currentUserId);
                const isSystemAdmin = currentUserId === '4UJm7FNog7ejzNIJLOBWjWBujsU2';
                const isTestGroup = groupId === 'j5ZXlHgVs0xi57KTJ75E' || 
                    (groupData.name && groupData.name.trim().toLowerCase() === 'halısah test grubu');

                if (!isCreator && !isAdmin && !isSystemAdmin && !isTestGroup) {
                    return { success: false, error: 'Sadece grup yöneticisi veya grubu oluşturan kişi silebilir.' };
                }

                // Delete matches for this group
                try {
                    const matchesRef = collection(db, 'matches');
                    const qMatches = query(matchesRef, where("groupId", "==", groupId));
                    const matchDocs = await getDocs(qMatches);
                    const matchDeletes = matchDocs.docs.map(mDoc => deleteDoc(doc(db, 'matches', mDoc.id)));
                    await Promise.all(matchDeletes);
                } catch (mErr) {
                    console.warn("Could not delete some matches during group delete:", mErr);
                }

                // Delete join requests for this group
                try {
                    const reqRef = collection(db, 'joinRequests');
                    const qReq = query(reqRef, where("groupId", "==", groupId));
                    const reqDocs = await getDocs(qReq);
                    const reqDeletes = reqDocs.docs.map(rDoc => deleteDoc(doc(db, 'joinRequests', rDoc.id)));
                    await Promise.all(reqDeletes);
                } catch (rErr) {
                    console.warn("Could not delete join requests:", rErr);
                }

                // Delete the group document
                await deleteDoc(groupRef);
            }

            // Immediately clear local state
            setGroups(prev => prev.filter(g => g.id !== groupId));
            setMatches(prev => prev.filter(m => m.groupId !== groupId));

            return { success: true };
        } catch (error) {
            console.error("Error deleting group:", error);
            return { success: false, error: error.message || 'Grup silinirken bir hata oluştu.' };
        }
    };

    const revertMatchToScheduled = async (matchId) => {
        try {
            if (!currentUser) return { success: false, error: 'Giriş yapılmalıdır.' };
            const matchRef = doc(db, 'matches', matchId);
            const matchSnap = await getDoc(matchRef);
            if (!matchSnap.exists()) {
                return { success: false, error: 'Maç bulunamadı.' };
            }
            const matchData = matchSnap.data();

            const currentUserId = String(currentUser.uid || currentUser.id);
            let group = groups.find(g => String(g.id) === String(matchData.groupId));
            if (!group && matchData.groupId) {
                try {
                    const groupSnap = await getDoc(doc(db, 'groups', matchData.groupId));
                    if (groupSnap.exists()) {
                        group = { id: groupSnap.id, ...groupSnap.data() };
                    }
                } catch (gErr) {
                    console.warn("Could not fetch group doc:", gErr);
                }
            }

            const isGroupAdmin = group && (
                String(group.createdBy) === currentUserId ||
                (Array.isArray(group.admins) && group.admins.map(String).includes(currentUserId))
            );
            const isMatchCreator = matchData && String(matchData.createdBy) === currentUserId;

            if (!isGroupAdmin && !isMatchCreator) {
                return { success: false, error: 'Bu işlem için grup yöneticisi olmalısınız.' };
            }

            await updateDoc(matchRef, {
                status: 'scheduled',
                score: null,
                stats: {}
            });
            setMatches(prevMatches => prevMatches.map(m => {
                if (m.id === matchId) {
                    return { ...m, status: 'scheduled', score: null, stats: {} };
                }
                return m;
            }));
            return { success: true };
        } catch (error) {
            console.error("Error reverting match to scheduled:", error);
            return { success: false, error: error.message || 'Maç durumu güncellenemedi.' };
        }
    };

    const updateMatchTeams = async (matchId, teamA, teamB, options = {}) => {
        try {
            const cleanTeamA = (teamA || []).map(p => ({
                ...p,
                name: toTitleCase(stripSenSuffix(p.name))
            }));
            const cleanTeamB = (teamB || []).map(p => ({
                ...p,
                name: toTitleCase(stripSenSuffix(p.name))
            }));

            const matchRef = doc(db, 'matches', matchId);
            const updatePayload = {
                teamA: cleanTeamA,
                teamB: cleanTeamB,
                playerIds: [...new Set([...cleanTeamA, ...cleanTeamB].map(p => p?.id).filter(id => typeof id === 'string'))]
            };

            if (options.teamAColor) updatePayload.teamAColor = options.teamAColor;
            if (options.teamBColor) updatePayload.teamBColor = options.teamBColor;
            if (options.teamAName) updatePayload.teamAName = options.teamAName;
            if (options.teamBName) updatePayload.teamBName = options.teamBName;

            await updateDoc(matchRef, updatePayload);

            setMatches(prev => prev.map(m => m.id === matchId ? { ...m, ...updatePayload } : m));
            return { success: true };
        } catch (error) {
            console.error("Error updating match teams:", error);
            return { success: false, error: 'Takımlar güncellenemedi.' };
        }
    };

    const assignMatchToSeason = async (matchId, seasonId) => {
        try {
            const matchRef = doc(db, 'matches', matchId);
            await updateDoc(matchRef, { seasonId });
        } catch (error) {
            console.error("Error assigning match:", error);
        }
    };

    const startSeason = async (groupId, seasonName) => {
        const seasonId = Date.now().toString();
        const newSeason = {
            id: seasonId,
            name: seasonName,
            startDate: new Date().toISOString(),
            status: 'active'
        };

        try {
            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                activeSeasonId: seasonId,
                seasons: arrayUnion(newSeason)
            });
        } catch (error) {
            console.error("Error starting season:", error);
        }
    };

    const endSeason = async (groupId) => {
        const group = groups.find(g => g.id === groupId);
        if (!group || !group.activeSeasonId) return;

        const updatedSeasons = (group.seasons || []).map(s =>
            s.id === group.activeSeasonId ? { ...s, endDate: new Date().toISOString(), status: 'completed' } : s
        );

        try {
            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                activeSeasonId: null,
                seasons: updatedSeasons
            });
        } catch (error) {
            console.error("Error ending season:", error);
        }
    };

    const updateGroupJerseyNumbers = async (groupId, jerseyNumbers) => {
        try {
            const groupRef = doc(db, 'groups', groupId);
            await updateDoc(groupRef, {
                jerseyNumbers
            });
            return { success: true };
        } catch (error) {
            console.error("Error updating jersey numbers:", error);
            return { success: false, error: 'Numaralar güncellenemedi.' };
        }
    };

    const calculateStats = (matchList) => {
        const stats = {};

        matchList.forEach(match => {
            if (!match) return;
            if (match.isDeleted === true || String(match.isDeleted) === 'true' || match.deleted === true || match.status === 'deleted') return;
            if (match.id === 'pwBj8lhsKu7UYbK80tBY' || match.id === 'YUqg4XB5mulZuC4GFTcR' || match.groupId === 'j5ZXlHgVs0xi57KTJ75E') return;

            const allPlayers = [...(match.teamA || []), ...(match.teamB || [])];
            allPlayers.forEach(player => {
                if (!player || !player.id) return; // Safety check

                if (!stats[player.id]) {
                    stats[player.id] = {
                        id: player.id,
                        name: toTitleCase(stripSenSuffix(player.name || 'Bilinmeyen')),
                        matches: 0,
                        goals: 0,
                        assists: 0,
                        wins: 0,
                        saves: 0,
                        cleanSheets: 0
                    };
                }
                stats[player.id].matches += 1;

                const playerIdStr = String(player.id);
                // Check for Clean Sheet and Wins
                const isTeamA = (match.teamA || []).some(p => String(p?.id || p?.uid) === playerIdStr);
                const isTeamB = (match.teamB || []).some(p => String(p?.id || p?.uid) === playerIdStr);

                if (match.score && typeof match.score.a === 'number' && typeof match.score.b === 'number') {
                    if (match.score.a > match.score.b && isTeamA) {
                        stats[player.id].wins += 1;
                    } else if (match.score.b > match.score.a && isTeamB) {
                        stats[player.id].wins += 1;
                    }
                }

                if (isTeamA && match.score && match.score.b === 0) {
                    stats[player.id].cleanSheets += 1;
                }
                if (isTeamB && match.score && match.score.a === 0) {
                    stats[player.id].cleanSheets += 1;
                }
            });

            if (match.stats) {
                Object.entries(match.stats).forEach(([playerId, playerStats]) => {
                    if (stats[playerId]) {
                        stats[playerId].goals += (playerStats.goals || 0);
                        stats[playerId].assists += (playerStats.assists || 0);
                        stats[playerId].saves += (playerStats.saves || 0);
                    }
                });
            }

            // Aggregate Ratings
            if (match.ratings) {
                Object.entries(match.ratings).forEach(([playerId, playerRatings]) => {
                    if (stats[playerId]) {
                        const votes = Object.values(playerRatings);
                        if (votes.length > 0) {
                            const sum = votes.reduce((a, b) => a + b, 0);
                            const avg = sum / votes.length;

                            if (!stats[playerId].totalRatingSum) stats[playerId].totalRatingSum = 0;
                            if (!stats[playerId].ratedMatchCount) stats[playerId].ratedMatchCount = 0;

                            stats[playerId].totalRatingSum += avg;
                            stats[playerId].ratedMatchCount += 1;
                        }
                    }
                });
            }
        });

        // Calculate Average
        Object.values(stats).forEach(playerStat => {
            playerStat.averageRating = playerStat.ratedMatchCount > 0
                ? (playerStat.totalRatingSum / playerStat.ratedMatchCount).toFixed(1)
                : '-';
        });
        return Object.values(stats).sort((a, b) => b.goals - a.goals);
    };

    const getSeasonStats = (groupId, seasonId) => {
        const seasonMatches = matches.filter(m =>
            m.groupId === groupId &&
            m.seasonId === seasonId &&
            m.status === 'played' &&
            !m.isDeleted
        );
        return calculateStats(seasonMatches);
    };

    const getAllTimeStats = (groupId) => {
        const groupMatches = matches.filter(m =>
            m.groupId === groupId &&
            m.status === 'played' &&
            !m.isDeleted
        );
        return calculateStats(groupMatches);
    };

    const getMyGroups = () => {
        return groups; // Already filtered by subscription
    };

    const getGroupMatches = (groupId) => {
        return matches.filter(m => m.groupId === groupId && !m.isDeleted);
    };

    const getDeletedGroupMatches = (groupId) => {
        // Collect from active state matches with isDeleted: true
        const stateDeleted = matches.filter(m => m.groupId === groupId && m.isDeleted === true);
        const stateDeletedIds = new Set(stateDeleted.map(m => m.id));

        // Also check local emergency backup trash for matches of this group not in state
        let localDeleted = [];
        try {
            const trash = JSON.parse(localStorage.getItem('halisaha_deleted_matches') || '[]');
            localDeleted = trash.filter(m => m.groupId === groupId && !stateDeletedIds.has(m.id));
        } catch (e) {
            console.warn(e);
        }

        return [...stateDeleted, ...localDeleted].sort((a, b) => {
            const dateA = a.deletedAt || a.date || '';
            const dateB = b.deletedAt || b.date || '';
            return String(dateB).localeCompare(String(dateA));
        });
    };

    const value = {
        groups,
        matches,
        invitations,
        createGroup,
        joinGroup,
        addGuestMember,
        removeGuestMember,
        mergeGuestToUser,
        givePlayerRating,
        removeMember,
        addAdmin,
        removeAdmin,
        getUsersDetails,
        sendInvitation,
        acceptInvitation,
        rejectInvitation,
        createMatch,
        finishMatch,
        deleteMatch,
        restoreMatch,
        permanentDeleteMatch,
        revertMatchToScheduled,
        assignMatchToSeason,
        startSeason,
        endSeason,
        getSeasonStats,
        getAllTimeStats,
        getMyGroups,
        getGroupMatches,
        getDeletedGroupMatches,
        fetchGroup,
        fetchMatch,
        sendJoinRequest,
        getJoinRequests,
        respondToJoinRequest,
        updateMatchTeams,
        updateMatchVenue,
        updateMatchPaymentTracking,
        updateGroupFeeSettings,
        updateGroupJerseyNumbers,
        cleanupGuestDuplicates,
        deleteGroup
    };

    return (
        <DataContext.Provider value={value}>
            {children}
        </DataContext.Provider>
    );
};
