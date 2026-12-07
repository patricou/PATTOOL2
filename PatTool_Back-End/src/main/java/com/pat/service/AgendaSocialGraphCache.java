package com.pat.service;

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.pat.repo.domain.Friend;
import com.pat.repo.domain.FriendGroup;
import com.pat.repo.domain.Member;
import com.pat.util.MemberReferenceIds;
import org.bson.Document;
import org.bson.types.ObjectId;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

/**
 * Charge une fois par fenêtre courte les relations nécessaires aux filtres de visibilité (amis + groupes),
 * en parallèle, pour éviter plusieurs allers-retours Mongo par requête agenda.
 *
 * <p>Les documents {@code friends} et {@code friendgroups} sont lus en BSON brut : les {@code @DBRef}
 * vers {@code members} (et l’historique GPS de chaque membre) ne sont pas résolus.</p>
 */
@Service
public class AgendaSocialGraphCache {

    private static final long TTL_SECONDS = 45L;

    private final MongoTemplate mongoTemplate;

    private final Cache<String, MemberSocialEdges> cache = CacheBuilder.newBuilder()
            .maximumSize(4000)
            .expireAfterWrite(TTL_SECONDS, TimeUnit.SECONDS)
            .build();

    public AgendaSocialGraphCache(MongoTemplate mongoTemplate) {
        this.mongoTemplate = mongoTemplate;
    }

    public MemberSocialEdges getEdges(String userId) {
        if (!StringUtils.hasText(userId)) {
            return MemberSocialEdges.EMPTY;
        }
        try {
            return cache.get(userId, () -> computeEdges(userId.trim()));
        } catch (ExecutionException e) {
            return MemberSocialEdges.EMPTY;
        }
    }

    public void clearCache() {
        cache.invalidateAll();
    }

    public long cacheEntryCount() {
        return cache.size();
    }

    private MemberSocialEdges computeEdges(String userId) {
        List<Object> ids = idCandidates(userId);
        if (ids.isEmpty()) {
            return MemberSocialEdges.EMPTY;
        }
        Query memberQuery = new Query(Criteria.where("_id").in(ids));
        memberQuery.fields().include("_id");
        if (mongoTemplate.findOne(memberQuery, Document.class, "members") == null) {
            return MemberSocialEdges.EMPTY;
        }
        CompletableFuture<List<Friend>> friendsFut = CompletableFuture.supplyAsync(() -> loadFriendStubs(userId));
        CompletableFuture<List<FriendGroup>> groupsFut = CompletableFuture.supplyAsync(() -> loadGroupStubs(userId));
        CompletableFuture.allOf(friendsFut, groupsFut).join();
        return new MemberSocialEdges(friendsFut.join(), groupsFut.join());
    }

    /** Amitiés réduites aux ids des deux membres, sans hydrater les documents Member. */
    private List<Friend> loadFriendStubs(String userId) {
        List<Object> ids = idCandidates(userId);
        if (ids.isEmpty()) {
            return List.of();
        }
        Query q = new Query(new Criteria().orOperator(
                Criteria.where("user1.$id").in(ids),
                Criteria.where("user2.$id").in(ids)
        ));
        q.fields().include("user1").include("user2");
        List<Document> rows = mongoTemplate.find(q, Document.class, "friends");
        List<Friend> out = new ArrayList<>(rows.size());
        for (Document row : rows) {
            String id1 = scalarId(row.get("user1"));
            String id2 = scalarId(row.get("user2"));
            if (!StringUtils.hasText(id1) && !StringUtils.hasText(id2)) {
                continue;
            }
            Friend friendship = new Friend();
            if (StringUtils.hasText(id1)) {
                friendship.setUser1(stubMember(id1));
            }
            if (StringUtils.hasText(id2)) {
                friendship.setUser2(stubMember(id2));
            }
            friendship.setFriendshipDate(new Date(0L));
            out.add(friendship);
        }
        return out;
    }

    /** Groupes dont le membre fait partie : id + nom seulement (pas la liste de membres). */
    private List<FriendGroup> loadGroupStubs(String userId) {
        List<Object> ids = idCandidates(userId);
        if (ids.isEmpty()) {
            return List.of();
        }
        Query q = new Query(Criteria.where("members.$id").in(ids));
        q.fields().include("_id").include("name");
        List<Document> rows = mongoTemplate.find(q, Document.class, "friendgroups");
        List<FriendGroup> groups = new ArrayList<>(rows.size());
        for (Document row : rows) {
            String id = scalarId(row.get("_id"));
            if (!StringUtils.hasText(id)) {
                continue;
            }
            FriendGroup group = new FriendGroup();
            group.setId(id);
            Object name = row.get("name");
            group.setName(name == null ? "" : name.toString());
            group.setCreationDate(new Date(0L));
            groups.add(group);
        }
        return groups;
    }

    private static Member stubMember(String id) {
        Member member = new Member();
        member.setId(id);
        return member;
    }

    private static String scalarId(Object raw) {
        String extracted = MemberReferenceIds.extractMemberId(raw);
        if (StringUtils.hasText(extracted)) {
            return extracted;
        }
        if (raw == null) {
            return null;
        }
        String text = raw.toString().trim();
        return text.isEmpty() ? null : text;
    }

    /** String and {@link ObjectId} forms, so a DBRef {@code $id} matches either storage. */
    private static List<Object> idCandidates(String userId) {
        if (!StringUtils.hasText(userId)) {
            return List.of();
        }
        String trimmed = userId.trim();
        List<Object> ids = new ArrayList<>();
        ids.add(trimmed);
        if (ObjectId.isValid(trimmed)) {
            try {
                ids.add(new ObjectId(trimmed));
            } catch (IllegalArgumentException ignored) {
                // keep the string form only
            }
        }
        return ids;
    }
}
