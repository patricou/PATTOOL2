package com.pat.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.index.Index;
import org.springframework.data.mongodb.core.index.IndexOperations;
import org.springframework.stereotype.Component;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import com.mongodb.client.MongoCollection;
import org.bson.Document;
import java.util.List;

/**
 * MongoDB Index Configuration
 * 
 * Creates indexes on the Evenement collection to optimize query performance,
 * especially when events have many FileUploaded files.
 * 
 * Indexes are created automatically on application startup.
 */
@Component
public class MongoIndexConfig {

    private static final Logger log = LoggerFactory.getLogger(MongoIndexConfig.class);
    private final MongoTemplate mongoTemplate;

    public MongoIndexConfig(MongoTemplate mongoTemplate) {
        this.mongoTemplate = mongoTemplate;
    }

    /**
     * Create all necessary indexes on application startup
     */
    @EventListener(ApplicationReadyEvent.class)
    public void createIndexes() {
        try {
            log.debug("========================================");
            log.debug("Creating MongoDB indexes for Evenement collection");
            log.debug("========================================");
            
            // First, list existing indexes for verification
            listExistingIndexes();

            // 1. Index on beginEventDate (most common sort field)
            // Used for sorting events by date (DESC order)
            createIndexIfNotExists("beginEventDate", Sort.Direction.DESC, 
                "Index on beginEventDate for efficient sorting");

            createIndexIfNotExists("endEventDate", Sort.Direction.ASC,
                "Index on endEventDate for agenda overlap (events still running in the visible range)");

            // 1b. Index on creationDate (alternative sort field)
            // Used for sorting events by creation date (DESC order)
            createIndexIfNotExists("creationDate", Sort.Direction.DESC, 
                "Index on creationDate for efficient sorting by creation date");

            // 2. Index on visibility (used in access criteria)
            // Used to filter public events
            createIndexIfNotExists("visibility", Sort.Direction.ASC, 
                "Index on visibility for access control filtering");

            // 3. Index on author.$id (DBRef ObjectId)
            // Used to find events by author
            createIndexIfNotExists("author.$id", Sort.Direction.ASC, 
                "Index on author.$id for finding events by author (ObjectId)");

            // 4. Index on author.id (string fallback)
            // Used as fallback when author is not ObjectId
            createIndexIfNotExists("author.id", Sort.Direction.ASC, 
                "Index on author.id for finding events by author (string)");

            // 5. Compound index: visibility + beginEventDate
            // Optimizes queries that filter by visibility and sort by date
            createCompoundIndexIfNotExists(
                new String[]{"visibility", "beginEventDate"},
                new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.DESC},
                "Compound index on visibility + beginEventDate for filtered and sorted queries");

            // 6. Compound index: author.$id + beginEventDate
            // Optimizes queries for user's events sorted by date
            createCompoundIndexIfNotExists(
                new String[]{"author.$id", "beginEventDate"},
                new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.DESC},
                "Compound index on author.$id + beginEventDate for user events");

            // 6b. Compound index: author.$id + creationDate
            // Optimizes queries for user's events sorted by creation date
            createCompoundIndexIfNotExists(
                new String[]{"author.$id", "creationDate"},
                new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.DESC},
                "Compound index on author.$id + creationDate for user events by creation date");

            // 7. Index on type (used in filtering)
            // Used to filter events by type
            createIndexIfNotExists("type", Sort.Direction.ASC, 
                "Index on type for filtering events by type");

            // 8. Text index on evenementName and comments
            // Used for text search (case-insensitive regex queries)
            // Note: MongoDB text indexes support $text queries, but we use regex
            // Still useful for partial matching performance
            // IMPORTANT: Drop any existing unique index on evenementName first
            dropUniqueIndexIfExists("evenementName");
            createIndexIfNotExists("evenementName", Sort.Direction.ASC, 
                "Index on evenementName for text search performance (non-unique)");

            createIndexIfNotExists("comments", Sort.Direction.ASC, 
                "Index on comments for text search performance");

            // 9. Indexes on FileUploaded array fields
            // These indexes help when querying or filtering within the fileUploadeds array
            // Especially important when events have many files (50+)
            
            // Index on fileUploadeds.fieldId - for finding files by ID
            createIndexIfNotExists("fileUploadeds.fieldId", Sort.Direction.ASC, 
                "Index on fileUploadeds.fieldId for efficient file lookup by ID");

            // Index on fileUploadeds.fileName - for finding files by name
            // Especially optimized for finding files with "thumbnail" in their name
            // Used in EvenementsRepositoryImpl and EvenementRestController to filter thumbnail files
            createIndexIfNotExists("fileUploadeds.fileName", Sort.Direction.ASC, 
                "Index on fileUploadeds.fileName for efficient file lookup by name (including thumbnail search)");

            // Index on fileUploadeds.fileType - for filtering files by type
            createIndexIfNotExists("fileUploadeds.fileType", Sort.Direction.ASC, 
                "Index on fileUploadeds.fileType for filtering files by type");

            // Index on fileUploadeds.uploaderMember.$id - for finding files by uploader
            createIndexIfNotExists("fileUploadeds.uploaderMember.$id", Sort.Direction.ASC, 
                "Index on fileUploadeds.uploaderMember.$id for finding files by uploader");

            // Index on thumbnail.fieldId - for finding events by thumbnail ID
            // Optimizes queries that need to find events with a specific thumbnail
            createIndexIfNotExists("thumbnail.fieldId", Sort.Direction.ASC, 
                "Index on thumbnail.fieldId for efficient thumbnail lookup");

            // 11. Index on discussionId - CRITICAL for discussion queries
            // Used to find events by their associated discussion ID
            // This is used frequently in DiscussionService.getAccessibleDiscussions()
            createIndexIfNotExists("discussionId", Sort.Direction.ASC, 
                "Index on discussionId for efficient event lookup by discussion");

            // 10. Compound index for common access pattern: visibility + type + beginEventDate
            // Optimizes filtered queries with sorting
            createCompoundIndexIfNotExists(
                new String[]{"visibility", "type", "beginEventDate"},
                new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.ASC, Sort.Direction.DESC},
                "Compound index on visibility + type + beginEventDate for complex filtered queries");

            // 10b. Compound index: visibility + beginEventDate + creationDate
            // Optimizes queries that might sort by either date field
            createCompoundIndexIfNotExists(
                new String[]{"visibility", "beginEventDate", "creationDate"},
                new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.DESC, Sort.Direction.DESC},
                "Compound index on visibility + beginEventDate + creationDate for flexible date sorting");

            log.debug("========================================");
            log.debug("MongoDB indexes for 'evenements' collection created successfully");
            log.debug("========================================");
            
            // List indexes again to verify they were created
            listExistingIndexes();
            
            // Create indexes for FriendGroup collection
            createFriendGroupIndexes();

            // Create indexes for UserConnectionLog collection
            createUserConnectionLogIndexes();

            // Links page: categorylink + urllink + friends lookups
            createLinksViewIndexes();

            // IoT LAN proxy targets: list by owner sorted by creation date
            createIotProxyTargetIndexes();

            createAssistantConversationIndexes();

            createIssTracePointIndexes();

            createCalendarAgendaIndexes();

            createMemberIndexes();
        } catch (Exception e) {
            log.error("Error creating MongoDB indexes", e);
        }
    }

    /** Members: looked up from the JWT (subject, then username) on almost every authenticated request. */
    private void createMemberIndexes() {
        createIndexIfNotExists("members", "keycloakId", Sort.Direction.ASC,
                "Members: resolve the current user from the JWT subject");
        createIndexIfNotExists("members", "userName", Sort.Direction.ASC,
                "Members: resolve the current user from the username");
    }

    /** Assistant : liste par propriétaire JWT ({@code ownerSubject}) triée par {@code updatedAt}. */
    private void createAssistantConversationIndexes() {
        try {
            log.debug("Creating MongoDB indexes for assistant_conversations");
            createCompoundIndexIfNotExists(
                    "assistant_conversations",
                    new String[] {"ownerSubject", "updatedAt"},
                    new Sort.Direction[] {Sort.Direction.ASC, Sort.Direction.DESC},
                    "Assistant conversations: by owner, newest first");
            log.debug("MongoDB indexes for assistant_conversations done");
        } catch (Exception e) {
            log.error("Error creating assistant_conversations MongoDB indexes", e);
        }
    }

    /** {@code GET /api/iot-proxies}: indexed by owner + creationDate; list uses projection without password. */
    private void createIotProxyTargetIndexes() {
        try {
            log.debug("Creating MongoDB indexes for iot_proxy_targets");
            createCompoundIndexIfNotExists("iot_proxy_targets",
                    new String[]{"owner", "creationDate"},
                    new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.DESC},
                    "IoT proxies: filter by owner, sort newest first");
            createIndexIfNotExists("iot_proxy_targets", "creationDate", Sort.Direction.DESC,
                    "IoT proxies: admin list sort by creationDate");
            backfillIotProxyPasswordPresenceFlags();
            log.debug("MongoDB indexes for iot_proxy_targets done");
        } catch (Exception e) {
            log.error("Error creating iot_proxy_targets MongoDB indexes", e);
        }
    }

    /**
     * Agenda month load: date overlap on appointments, and the id lookups that attach
     * a to-do list or a note without scanning those collections.
     */
    private void createCalendarAgendaIndexes() {
        try {
            log.debug("Creating MongoDB indexes for calendar agenda");
            createIndexIfNotExists("calendar_appointments", "startDate", Sort.Direction.ASC,
                    "Agenda: appointments starting before the visible range end");
            createIndexIfNotExists("calendar_appointments", "endDate", Sort.Direction.ASC,
                    "Agenda: appointments ending after the visible range start");
            createCompoundIndexIfNotExists("calendar_appointments",
                    new String[]{"startDate", "endDate"},
                    new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.ASC},
                    "Agenda: appointment overlap");
            createIndexIfNotExists("calendar_appointments", "ownerMemberId", Sort.Direction.ASC,
                    "Agenda: appointments owned by a member");
            createIndexIfNotExists("calendar_appointments", "visibility", Sort.Direction.ASC,
                    "Agenda: public appointments");
            createIndexIfNotExists("todo_lists", "evenementId", Sort.Direction.ASC,
                    "Agenda: to-do list linked to an activity");
            createIndexIfNotExists("todo_lists", "calendarAppointmentId", Sort.Direction.ASC,
                    "Agenda: to-do list linked to an appointment");
            createIndexIfNotExists("notes", "evenementId", Sort.Direction.ASC,
                    "Agenda: note linked to an activity");
            createIndexIfNotExists("notes", "calendarAppointmentId", Sort.Direction.ASC,
                    "Agenda: note linked to an appointment");
            log.debug("MongoDB indexes for calendar agenda done");
        } catch (Exception e) {
            log.error("Error creating calendar agenda MongoDB indexes", e);
        }
    }

    /** ISS ground-track samples: purge and range queries by {@code recordedAt}. */
    private void createIssTracePointIndexes() {
        try {
            log.debug("Creating MongoDB indexes for iss_trace_points");
            createIndexIfNotExists("iss_trace_points", "recordedAt", Sort.Direction.ASC,
                    "ISS trace: retention purge and chronological reads");
            log.debug("MongoDB indexes for iss_trace_points done");
        } catch (Exception e) {
            log.error("Error creating iss_trace_points MongoDB indexes", e);
        }
    }

    /** Sets {@code upstreamAuthPasswordPresent} for list queries that omit {@code upstreamPassword}. Idempotent. */
    private void backfillIotProxyPasswordPresenceFlags() {
        try {
            Query hasSecret = new Query(new Criteria().andOperator(
                    Criteria.where("upstreamPassword").exists(true),
                    Criteria.where("upstreamPassword").ne(null),
                    Criteria.where("upstreamPassword").ne("")));
            long setTrue = mongoTemplate.updateMulti(hasSecret,
                    new Update().set("upstreamAuthPasswordPresent", true),
                    "iot_proxy_targets").getModifiedCount();

            Query emptySecret = new Query(new Criteria().orOperator(
                    Criteria.where("upstreamPassword").exists(false),
                    Criteria.where("upstreamPassword").is(null),
                    Criteria.where("upstreamPassword").is("")));
            long setFalse = mongoTemplate.updateMulti(emptySecret,
                    new Update().set("upstreamAuthPasswordPresent", false),
                    "iot_proxy_targets").getModifiedCount();

            log.debug("iot_proxy_targets upstreamAuthPasswordPresent backfill: modified {} with secret, {} without",
                    setTrue, setFalse);
        } catch (Exception e) {
            log.warn("iot_proxy_targets upstreamAuthPasswordPresent backfill failed: {}", e.getMessage());
        }
    }

    /**
     * Indexes for /links-view: sorted reads on categorylink & urllink, and friend list by member.
     */
    private void createLinksViewIndexes() {
        try {
            log.debug("========================================");
            log.debug("Creating MongoDB indexes for links-view (categorylink, urllink, friends)");
            log.debug("========================================");

            listExistingIndexes("categorylink");
            // Sort-only path (legacy full collection read)
            createIndexIfNotExists("categorylink", "categoryName", Sort.Direction.ASC,
                    "Links: sort categories by name");
            // Filter + sort when visibility is pushed to the query
            createCompoundIndexIfNotExists("categorylink",
                    new String[]{"visibility", "categoryName"},
                    new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.ASC},
                    "Links: filter by visibility then sort by categoryName");

            listExistingIndexes("urllink");
            createIndexIfNotExists("urllink", "linkName", Sort.Direction.ASC,
                    "Links: sort links by name");
            createCompoundIndexIfNotExists("urllink",
                    new String[]{"visibility", "linkName"},
                    new Sort.Direction[]{Sort.Direction.ASC, Sort.Direction.ASC},
                    "Links: filter by visibility then sort by linkName");
            createIndexIfNotExists("urllink", "author.$id", Sort.Direction.ASC,
                    "Links: author DBRef for private/friends visibility");

            listExistingIndexes("friends");
            createIndexIfNotExists("friends", "user1.$id", Sort.Direction.ASC,
                    "Friends: lookup friendships by user1");
            createIndexIfNotExists("friends", "user2.$id", Sort.Direction.ASC,
                    "Friends: lookup friendships by user2");

            log.debug("========================================");
            log.debug("MongoDB indexes for links-view collections created successfully");
            log.debug("========================================");

            listExistingIndexes("categorylink");
            listExistingIndexes("urllink");
            listExistingIndexes("friends");
        } catch (Exception e) {
            log.error("Error creating links-view MongoDB indexes", e);
        }
    }

    /**
     * Create indexes for the userConnectionLogs collection
     */
    private void createUserConnectionLogIndexes() {
        try {
            log.debug("========================================");
            log.debug("Creating MongoDB indexes for UserConnectionLog collection");
            log.debug("========================================");

            // List existing indexes
            listExistingIndexes("userConnectionLogs");

            // 1. Index on connectionDate (CRITICAL for date range filter + sort DESC)
            createIndexIfNotExists("userConnectionLogs", "connectionDate", Sort.Direction.DESC,
                    "Index on connectionDate for efficient date filtering and sorting");

            // 2. Index on discussionId (used for cleanup / linking)
            createIndexIfNotExists("userConnectionLogs", "discussionId", Sort.Direction.ASC,
                    "Index on discussionId for efficient log lookup by discussion");

            // 3. Index on member.$id (useful for user-specific diagnostics if needed)
            createIndexIfNotExists("userConnectionLogs", "member.$id", Sort.Direction.ASC,
                    "Index on member.$id for efficient log lookup by member");

            log.debug("========================================");
            log.debug("MongoDB indexes for 'userConnectionLogs' collection created successfully");
            log.debug("========================================");

            // List indexes again to verify they were created
            listExistingIndexes("userConnectionLogs");
        } catch (Exception e) {
            log.error("Error creating UserConnectionLog indexes", e);
        }
    }

    /**
     * Create indexes for the friendgroups collection
     */
    private void createFriendGroupIndexes() {
        try {
            log.debug("========================================");
            log.debug("Creating MongoDB indexes for FriendGroup collection");
            log.debug("========================================");
            
            // List existing indexes
            listExistingIndexes("friendgroups");

            // 1. Index on discussionId - CRITICAL for discussion queries
            // Used to find friend groups by their associated discussion ID
            // This is used frequently in DiscussionService.getAccessibleDiscussions()
            createIndexIfNotExists("friendgroups", "discussionId", Sort.Direction.ASC, 
                "Index on discussionId for efficient friend group lookup by discussion");

            // 2. Index on owner.$id (DBRef ObjectId)
            // Used to find friend groups by owner
            createIndexIfNotExists("friendgroups", "owner.$id", Sort.Direction.ASC, 
                "Index on owner.$id for finding friend groups by owner (ObjectId)");

            // 3. Index on owner.id (string fallback)
            // Used as fallback when owner is not ObjectId
            createIndexIfNotExists("friendgroups", "owner.id", Sort.Direction.ASC, 
                "Index on owner.id for finding friend groups by owner (string)");

            // 4. Index on members.$id (DBRef ObjectId array)
            // Used to find friend groups where a member is in the members list
            createIndexIfNotExists("friendgroups", "members.$id", Sort.Direction.ASC, 
                "Index on members.$id for finding friend groups by member");

            // 5. Index on authorizedUsers.$id (DBRef ObjectId array)
            // Used to find friend groups where a user is in the authorizedUsers list
            createIndexIfNotExists("friendgroups", "authorizedUsers.$id", Sort.Direction.ASC, 
                "Index on authorizedUsers.$id for finding friend groups by authorized user");

            log.debug("========================================");
            log.debug("MongoDB indexes for 'friendgroups' collection created successfully");
            log.debug("========================================");
            
            // List indexes again to verify they were created
            listExistingIndexes("friendgroups");
            
            // Create indexes for Discussion collection
            createDiscussionIndexes();
        } catch (Exception e) {
            log.error("Error creating FriendGroup indexes", e);
        }
    }

    /**
     * Create indexes for the discussions collection
     */
    private void createDiscussionIndexes() {
        try {
            log.debug("========================================");
            log.debug("Creating MongoDB indexes for Discussion collection");
            log.debug("========================================");
            
            // List existing indexes
            listExistingIndexes("discussions");

            // 1. Index on creationDate - CRITICAL for getDefaultDiscussion() fallback
            // Used for sorting discussions by creation date (DESC order)
            // This is used when defaultDiscussionId is not set - uses limit(1) with this index
            createIndexIfNotExists("discussions", "creationDate", Sort.Direction.DESC, 
                "Index on creationDate for efficient sorting (used in getDefaultDiscussion fallback)");

            // 2. Index on _id is automatic in MongoDB, but ensure it exists
            // This is already the default, but we log it for completeness
            log.debug("✓ _id index exists by default (used for findById queries)");

            log.debug("========================================");
            log.debug("MongoDB indexes for 'discussions' collection created successfully");
            log.debug("========================================");
            
            // List indexes again to verify they were created
            listExistingIndexes("discussions");
        } catch (Exception e) {
            log.error("Error creating Discussion indexes", e);
        }
    }
    
    /**
     * List all existing indexes on a collection for verification
     */
    private void listExistingIndexes() {
        listExistingIndexes("evenements");
    }

    /**
     * List all existing indexes on a specific collection for verification
     */
    private void listExistingIndexes(String collectionName) {
        try {
            IndexOperations indexOps = mongoTemplate.indexOps(collectionName);
            var indexes = indexOps.getIndexInfo();
            log.debug("Existing indexes on '{}' collection: {}", collectionName, indexes.size());
            for (var indexInfo : indexes) {
                log.debug("  - {}: {}", indexInfo.getName(), indexInfo.toString());
            }
        } catch (Exception e) {
            log.error("Could not list existing indexes for collection '{}': {}", collectionName, e.getMessage());
        }
    }

    /**
     * Create a simple index if it doesn't already exist (for evenements collection)
     */
    private void createIndexIfNotExists(String field, Sort.Direction direction, String description) {
        createIndexIfNotExists("evenements", field, direction, description);
    }

    /**
     * Create a simple index if it doesn't already exist (for a specific collection)
     */
    private void createIndexIfNotExists(String collectionName, String field, Sort.Direction direction, String description) {
        try {
            IndexOperations indexOps = mongoTemplate.indexOps(collectionName);
            Index index = new Index().on(field, direction).named(field.replace(".", "_") + "_idx");
            String indexName = indexOps.ensureIndex(index);
            if (indexName != null && !indexName.isEmpty()) {
                log.debug("✓ Created index on '{}': {} ({})", collectionName, indexName, description);
            } else {
                log.debug("✓ Index on '{}'.{} already exists or was created ({})", collectionName, field, description);
            }
        } catch (Exception e) {
            log.error("Error creating index on '{}'.{}: {}", collectionName, field, e.getMessage(), e);
        }
    }

    /**
     * Create a compound index if it doesn't already exist
     */
    private void createCompoundIndexIfNotExists(String[] fields, Sort.Direction[] directions, String description) {
        createCompoundIndexIfNotExists("evenements", fields, directions, description);
    }

    /**
     * Create a compound index on a specific collection if it doesn't already exist
     */
    private void createCompoundIndexIfNotExists(String collectionName, String[] fields, Sort.Direction[] directions, String description) {
        try {
            if (fields.length != directions.length) {
                log.error("Fields and directions arrays must have the same length");
                return;
            }

            IndexOperations indexOps = mongoTemplate.indexOps(collectionName);
            Index index = new Index();
            for (int i = 0; i < fields.length; i++) {
                index.on(fields[i], directions[i]);
            }

            // evenements: keep legacy names (e.g. visibility_beginEventDate_idx) — DB may already have them;
            // a different name on the same keys causes IndexOptionsConflict (code 85).
            String indexName = "evenements".equals(collectionName)
                    ? String.join("_", fields).replace(".", "_") + "_idx"
                    : collectionName + "_" + String.join("_", fields).replace(".", "_") + "_idx";
            index.named(indexName);

            String createdIndexName = indexOps.ensureIndex(index);
            if (createdIndexName != null && !createdIndexName.isEmpty()) {
                log.debug("✓ Created compound index on '{}': {} ({})", collectionName, createdIndexName, description);
            } else {
                log.debug("✓ Compound index on '{}'.{} already exists or was created ({})", collectionName, String.join(", ", fields), description);
            }
        } catch (Exception e) {
            log.error("Error creating compound index on '{}'.{}: {}",
                    collectionName, String.join(", ", fields), e.getMessage(), e);
        }
    }

    /**
     * Drop a unique index on a field if it exists
     * This is used to remove unique constraints that prevent duplicate values
     */
    private void dropUniqueIndexIfExists(String field) {
        try {
            MongoCollection<Document> collection = mongoTemplate.getCollection("evenements");
            List<Document> indexes = collection.listIndexes().into(new java.util.ArrayList<>());
            
            for (Document indexDoc : indexes) {
                String indexName = indexDoc.getString("name");
                Document keyDoc = indexDoc.get("key", Document.class);
                
                // Check if this index is on the specified field and is unique
                if (keyDoc != null && keyDoc.size() == 1 && keyDoc.containsKey(field)) {
                    Boolean isUnique = indexDoc.getBoolean("unique", false);
                    if (Boolean.TRUE.equals(isUnique)) {
                        log.debug("Found unique index '{}' on field '{}', dropping it to allow duplicate values", indexName, field);
                        try {
                            collection.dropIndex(indexName);
                            log.debug("✓ Dropped unique index '{}' on field '{}'", indexName, field);
                        } catch (Exception dropException) {
                            log.error("Could not drop unique index '{}': {}", indexName, dropException.getMessage());
                        }
                    }
                }
            }
        } catch (Exception e) {
            log.error("Error checking/dropping unique index on field '{}': {}", field, e.getMessage());
        }
    }
}

