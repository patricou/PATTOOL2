package com.pat.service;

import com.pat.repo.DiscussionRepository;
import com.pat.repo.EvenementsRepository;
import com.pat.repo.FriendGroupRepository;
import com.pat.repo.FriendRepository;
import com.pat.repo.MembersRepository;
import com.pat.repo.UserConnectionLogRepository;
import com.pat.repo.domain.Discussion;
import com.pat.repo.domain.DiscussionItemDTO;
import com.pat.repo.domain.DiscussionMessage;
import com.pat.repo.domain.Member;
import com.pat.repo.domain.Friend;
import com.pat.repo.domain.DiscussionStatisticsDTO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.aggregation.Aggregation;
import org.springframework.data.mongodb.core.aggregation.AggregationOperation;
import org.springframework.data.mongodb.core.aggregation.AggregationResults;
import org.springframework.data.mongodb.core.aggregation.ArrayOperators;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;
import org.bson.Document;

import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * Service for managing discussions and messages
 */
@Service
public class DiscussionService {

    private static final Logger log = LoggerFactory.getLogger(DiscussionService.class);

    @Autowired
    private DiscussionRepository discussionRepository;

    @Autowired
    private MembersRepository membersRepository;

    @Autowired
    private EvenementsRepository evenementsRepository;

    @Autowired
    private FriendGroupRepository friendGroupRepository;

    @Autowired
    private UserConnectionLogRepository userConnectionLogRepository;

    @Autowired
    private FriendRepository friendRepository;

    @Autowired
    private MongoTemplate mongoTemplate;

    @Value("${app.discussion.default.id:}")
    private String defaultDiscussionId;

    /**
     * Get all discussions ordered by creation date (newest first)
     */
    public List<Discussion> getAllDiscussions() {
        return discussionRepository.findAllByOrderByCreationDateDesc();
    }

    /**
     * Get the default discussion (Discussion Generale)
     * Uses the ID from application.properties, or falls back to the newest discussion
     */
    public Discussion getDefaultDiscussion() {
        if (defaultDiscussionId != null && !defaultDiscussionId.isEmpty()) {
            return discussionRepository.findById(defaultDiscussionId).orElse(null);
        }
        // Fallback: return the newest discussion
        List<Discussion> discussions = discussionRepository.findAllByOrderByCreationDateDesc();
        return discussions.isEmpty() ? null : discussions.get(0);
    }

    /**
     * Get the default discussion FAST - optimized version
     * Uses direct ID lookup with _id index (fastest possible query)
     * For fallback, uses limit(1) to get only newest discussion
     */
    private Discussion getDefaultDiscussionFast() {
        if (defaultDiscussionId != null && !defaultDiscussionId.isEmpty()) {
            // Fast path: direct ID lookup using _id index (O(1) lookup, fastest possible)
            java.util.Optional<Discussion> opt = discussionRepository.findById(defaultDiscussionId);
            if (opt.isPresent()) {
                return opt.get();
            }
        }
        // Fallback: get newest discussion using limit(1) - much faster than findAll()
        // Uses creationDate index for sorting, limit ensures only 1 document is returned
        Query query = new Query();
        query.with(org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "creationDate"));
        query.limit(1);
        List<Discussion> discussions = mongoTemplate.find(query, Discussion.class, "discussions");
        return discussions.isEmpty() ? null : discussions.get(0);
    }

    /**
     * Get last message date FAST - uses aggregation (ultra-fast)
     * Returns the date of the last message, or null if no messages
     */
    private Date getLastMessageDateFast(String discussionId) {
        if (discussionId == null || discussionId.trim().isEmpty()) {
            return null;
        }
        
        try {
            // Use aggregation to get last message date without loading all messages
            Aggregation aggregation = Aggregation.newAggregation(
                Aggregation.match(Criteria.where("_id").is(discussionId)
                    .and("messages").exists(true).ne(java.util.Collections.emptyList())),
                Aggregation.unwind("messages"),
                Aggregation.group().max("messages.dateTime").as("lastMessageDate"),
                Aggregation.project("lastMessageDate")
            );
            
            AggregationResults<Document> results = mongoTemplate.aggregate(aggregation, "discussions", Document.class);
            
            if (results.getMappedResults() != null && !results.getMappedResults().isEmpty()) {
                Document doc = results.getMappedResults().get(0);
                Object dateObj = doc.get("lastMessageDate");
                if (dateObj instanceof Date) {
                    return (Date) dateObj;
                }
            }
            return null;
        } catch (Exception e) {
            log.debug("Error getting last message date for discussion {}: {}", discussionId, e.getMessage());
            return null;
        }
    }

    /**
     * Check if a discussion has messages WITHOUT loading them (ultra-fast)
     * Uses MongoDB aggregation to count messages - much faster than loading them
     * Returns message count (0 if no messages or discussion doesn't exist)
     */
    private long getMessageCountFast(String discussionId) {
        if (discussionId == null || discussionId.trim().isEmpty()) {
            return 0;
        }
        
        try {
            // Use aggregation to count messages without loading them
            Aggregation aggregation = Aggregation.newAggregation(
                Aggregation.match(Criteria.where("_id").is(discussionId)),
                Aggregation.project()
                    .and(ArrayOperators.Size.lengthOfArray("$messages")).as("count")
            );
            
            AggregationResults<Document> results = mongoTemplate.aggregate(aggregation, "discussions", Document.class);
            
            if (results.getMappedResults() != null && !results.getMappedResults().isEmpty()) {
                Document doc = results.getMappedResults().get(0);
                if (doc.containsKey("count")) {
                    Object countObj = doc.get("count");
                    if (countObj instanceof Integer) {
                        return ((Integer) countObj).longValue();
                    } else if (countObj instanceof Long) {
                        return (Long) countObj;
                    } else if (countObj instanceof Number) {
                        return ((Number) countObj).longValue();
                    }
                }
            }
            return 0;
        } catch (Exception e) {
            log.debug("Error getting message count for discussion {}: {}", discussionId, e.getMessage());
            return 0;
        }
    }

    /**
     * Batch get message counts for multiple discussions (ULTRA-FAST)
     * Uses MongoDB aggregation to count messages for all discussions in a single query
     * Returns a map of discussionId -> messageCount
     * PERFORMANCE: Single aggregation query instead of N individual queries
     */
    private java.util.Map<String, Long> batchGetMessageCounts(java.util.Set<String> discussionIds) {
        java.util.Map<String, Long> result = new java.util.HashMap<>();
        
        if (discussionIds == null || discussionIds.isEmpty()) {
            return result;
        }
        
        try {
            // Use aggregation to count messages for all discussions at once
            java.util.List<String> discussionIdList = new java.util.ArrayList<>(discussionIds);
            Aggregation aggregation = Aggregation.newAggregation(
                Aggregation.match(Criteria.where("_id").in(discussionIdList)),
                Aggregation.project()
                    .and("_id").as("discussionId")
                    .and(ArrayOperators.Size.lengthOfArray("$messages")).as("count")
            );
            
            AggregationResults<Document> results = mongoTemplate.aggregate(aggregation, "discussions", Document.class);
            
            if (results.getMappedResults() != null) {
                for (Document doc : results.getMappedResults()) {
                    String discussionId = doc.getString("discussionId");
                    if (discussionId != null) {
                        Object countObj = doc.get("count");
                        long count = 0;
                        if (countObj instanceof Integer) {
                            count = ((Integer) countObj).longValue();
                        } else if (countObj instanceof Long) {
                            count = (Long) countObj;
                        } else if (countObj instanceof Number) {
                            count = ((Number) countObj).longValue();
                        }
                        result.put(discussionId, count);
                    }
                }
            }
            
            // Fill in 0 for discussions not found (they have no messages or don't exist)
            for (String id : discussionIds) {
                if (!result.containsKey(id)) {
                    result.put(id, 0L);
                }
            }
            
        } catch (Exception e) {
            log.debug("Error batch getting message counts: {}", e.getMessage());
            // Fill in 0 for all on error
            for (String id : discussionIds) {
                result.put(id, 0L);
            }
        }
        
        return result;
    }

    /**
     * Batch get message counts and last message dates for multiple discussions (ULTRA-FAST)
     * Uses MongoDB aggregation to get both count and last message date in a single query
     * Returns a map of discussionId -> MessageStats (count and lastMessageDate)
     * PERFORMANCE: Single aggregation query instead of N individual queries
     */
    private static class MessageStats {
        long count;
        Date lastMessageDate;
        
        MessageStats(long count, Date lastMessageDate) {
            this.count = count;
            this.lastMessageDate = lastMessageDate;
        }
    }

    /**
     * Count + last message date in one aggregation (single round-trip vs two).
     */
    private java.util.Map<String, MessageStats> batchGetMessageStats(java.util.Set<String> discussionIds) {
        java.util.Map<String, MessageStats> result = new java.util.HashMap<>();
        
        if (discussionIds == null || discussionIds.isEmpty()) {
            return result;
        }
        
        for (String id : discussionIds) {
            result.put(id, new MessageStats(0L, null));
        }
        
        java.util.List<String> discussionIdList = new java.util.ArrayList<>(discussionIds);
        
        try {
            Document mapSpec = new Document("input",
                    new Document("$ifNull", java.util.Arrays.asList("$messages", java.util.Collections.emptyList())))
                .append("as", "m")
                .append("in", "$$m.dateTime");
            AggregationOperation projectStats = context -> new Document("$project",
                new Document("discussionId", "$_id")
                    .append("count", new Document("$size",
                        new Document("$ifNull", java.util.Arrays.asList("$messages", java.util.Collections.emptyList()))))
                    .append("lastMessageDate", new Document("$max", new Document("$map", mapSpec)))
            );
            
            Aggregation aggregation = Aggregation.newAggregation(
                Aggregation.match(Criteria.where("_id").in(discussionIdList)),
                projectStats
            );
            
            AggregationResults<Document> aggResults = mongoTemplate.aggregate(aggregation, "discussions", Document.class);
            if (aggResults.getMappedResults() != null) {
                for (Document doc : aggResults.getMappedResults()) {
                    Object idObj = doc.get("discussionId");
                    String discussionId = null;
                    if (idObj instanceof String) {
                        discussionId = (String) idObj;
                    } else if (idObj instanceof org.bson.types.ObjectId) {
                        discussionId = ((org.bson.types.ObjectId) idObj).toString();
                    } else if (idObj != null) {
                        discussionId = idObj.toString();
                    }
                    
                    if (discussionId != null && result.containsKey(discussionId)) {
                        Object countObj = doc.get("count");
                        long count = 0;
                        if (countObj instanceof Integer) {
                            count = ((Integer) countObj).longValue();
                        } else if (countObj instanceof Long) {
                            count = (Long) countObj;
                        } else if (countObj instanceof Number) {
                            count = ((Number) countObj).longValue();
                        }
                        result.get(discussionId).count = count;
                        
                        Object dateObj = doc.get("lastMessageDate");
                        if (dateObj instanceof Date) {
                            result.get(discussionId).lastMessageDate = (Date) dateObj;
                        }
                    }
                }
            }
        } catch (Exception e) {
            log.error("Error batch getting message stats: {}", e.getMessage(), e);
            for (String id : discussionIds) {
                if (!result.containsKey(id)) {
                    result.put(id, new MessageStats(0L, null));
                }
            }
        }
        
        return result;
    }

    /**
     * Get a discussion FAST - loads WITHOUT messages using MongoDB projection (ultra-fast)
     * Uses MongoDB projection to exclude messages field (massive performance gain)
     * This allows discussions to appear instantly, messages can be loaded later if needed
     */
    private Discussion getDiscussionFastWithoutMessages(String discussionId) {
        if (discussionId == null || discussionId.trim().isEmpty()) {
            return null;
        }
        
        try {
            // Load discussion WITHOUT messages using projection (ultra-fast)
            Query query = new Query(Criteria.where("_id").is(discussionId));
            query.fields().exclude("messages"); // Exclude messages field - HUGE performance gain!
            Discussion discussion = mongoTemplate.findOne(query, Discussion.class, "discussions");
            
            if (discussion != null) {
                // Initialize empty messages list to avoid null pointer
                discussion.setMessages(new java.util.ArrayList<>());
            }
            
            return discussion;
        } catch (Exception e) {
            log.debug("Error loading discussion {} without messages, falling back to normal load: {}", discussionId, e.getMessage());
            // Fallback to normal load if projection fails
            return discussionRepository.findById(discussionId).orElse(null);
        }
    }

    /**
     * Batch-load discussions without the messages array (single round-trip per chunk).
     */
    private java.util.Map<String, Discussion> batchGetDiscussionsWithoutMessages(java.util.Set<String> discussionIds) {
        java.util.Map<String, Discussion> map = new java.util.HashMap<>();
        if (discussionIds == null || discussionIds.isEmpty()) {
            return map;
        }
        java.util.List<String> idList = new java.util.ArrayList<>(discussionIds);
        final int chunkSize = 500;
        for (int i = 0; i < idList.size(); i += chunkSize) {
            int end = Math.min(i + chunkSize, idList.size());
            java.util.List<String> chunk = idList.subList(i, end);
            Query query = new Query(Criteria.where("_id").in(chunk));
            query.fields().exclude("messages");
            java.util.List<Discussion> found = mongoTemplate.find(query, Discussion.class, "discussions");
            for (Discussion d : found) {
                if (d != null && d.getId() != null) {
                    d.setMessages(new java.util.ArrayList<>());
                    map.put(d.getId(), d);
                }
            }
        }
        return map;
    }

    /**
     * Create DiscussionItemDTO FAST - without processing messages
     * This version skips message processing for ultra-fast initial display
     * Message count/date can be calculated later if needed
     * The discussion appears INSTANTLY with default values
     */
    private DiscussionItemDTO createDiscussionItemDTOFast(String discussionId, String title, String type, Discussion discussion) {
        DiscussionItemDTO item = new DiscussionItemDTO(discussionId, title, type, discussion);
        
        // Set default values - messages not loaded (ultra-fast)
        // This allows instant display - message count/date can be updated later if needed
        item.setMessageCount(0L);
        item.setLastMessageDate(null);
        
        return item;
    }

    /**
     * Get a discussion by ID
     */
    public Discussion getDiscussionById(String id) {
        return discussionRepository.findById(id).orElse(null);
    }

    /**
     * Create a new discussion
     */
    public Discussion createDiscussion(String createdByUserName, String title) {
        Member creator = membersRepository.findByUserName(createdByUserName);
        if (creator == null) {
            throw new IllegalArgumentException("Member not found: " + createdByUserName);
        }

        Discussion discussion = new Discussion(creator, title);
        return discussionRepository.save(discussion);
    }

    /**
     * Add a message to a discussion
     */
    public DiscussionMessage addMessage(String discussionId, String authorUserName, String message, 
                                        String imageUrl, String imageFileName, 
                                        String videoUrl, String videoFileName) {
        Discussion discussion = discussionRepository.findById(discussionId)
                .orElseThrow(() -> new IllegalArgumentException("Discussion not found: " + discussionId));

        Member author = membersRepository.findByUserName(authorUserName);
        if (author == null) {
            throw new IllegalArgumentException("Member not found: " + authorUserName);
        }

        DiscussionMessage discussionMessage = new DiscussionMessage();
        discussionMessage.setId(UUID.randomUUID().toString());
        discussionMessage.setAuthor(author);
        discussionMessage.setDateTime(new Date());
        discussionMessage.setMessage(message);
        
        if (imageUrl != null && !imageUrl.isEmpty()) {
            discussionMessage.setImageUrl(imageUrl);
            discussionMessage.setImageFileName(imageFileName);
        }
        
        if (videoUrl != null && !videoUrl.isEmpty()) {
            discussionMessage.setVideoUrl(videoUrl);
            discussionMessage.setVideoFileName(videoFileName);
        }

        if (discussion.getMessages() == null) {
            discussion.setMessages(new java.util.ArrayList<>());
        }
        discussion.getMessages().add(discussionMessage);
        
        discussionRepository.save(discussion);
        
        log.debug("Message added to discussion {} by user {}", discussionId, authorUserName);
        return discussionMessage;
    }

    /**
     * Delete a message from a discussion
     */
    public boolean deleteMessage(String discussionId, String messageId, String userName) {
        Discussion discussion = discussionRepository.findById(discussionId)
                .orElseThrow(() -> new IllegalArgumentException("Discussion not found: " + discussionId));

        if (discussion.getMessages() == null) {
            return false;
        }

        DiscussionMessage messageToDelete = discussion.getMessages().stream()
                .filter(msg -> msg.getId().equals(messageId))
                .findFirst()
                .orElse(null);

        if (messageToDelete == null) {
            return false;
        }

        // Only allow deletion if the user is the author
        if (messageToDelete.getAuthor() != null && 
            messageToDelete.getAuthor().getUserName().equals(userName)) {
            discussion.getMessages().remove(messageToDelete);
            discussionRepository.save(discussion);
            log.debug("Message {} deleted from discussion {} by user {}", messageId, discussionId, userName);
            return true;
        }

        return false;
    }

    /**
     * Update a message in a discussion
     */
    public DiscussionMessage updateMessage(String discussionId, String messageId, String newMessage, String userName) {
        Discussion discussion = discussionRepository.findById(discussionId)
                .orElseThrow(() -> new IllegalArgumentException("Discussion not found: " + discussionId));

        if (discussion.getMessages() == null) {
            throw new IllegalArgumentException("No messages in discussion");
        }

        DiscussionMessage messageToUpdate = discussion.getMessages().stream()
                .filter(msg -> msg.getId().equals(messageId))
                .findFirst()
                .orElse(null);

        if (messageToUpdate == null) {
            throw new IllegalArgumentException("Message not found: " + messageId);
        }

        // Only allow update if the user is the author
        if (messageToUpdate.getAuthor() != null && 
            messageToUpdate.getAuthor().getUserName().equals(userName)) {
            messageToUpdate.setMessage(newMessage);
            discussionRepository.save(discussion);
            log.info("Message {} updated in discussion {} by user {}", messageId, discussionId, userName);
            return messageToUpdate;
        }

        throw new SecurityException("User not authorized to update this message");
    }

    /**
     * Get all messages for a discussion
     * If the discussion doesn't exist, try to find the associated event and create the discussion
     */
    public List<DiscussionMessage> getMessages(String discussionId) {
        Discussion discussion = discussionRepository.findById(discussionId).orElse(null);
        
        if (discussion == null) {
            // Discussion doesn't exist, try to find associated event or friend group and create it
            log.warn("Discussion {} does not exist, attempting to find associated event or friend group and create discussion", discussionId);
            
            // First, try to find an associated event
            java.util.Optional<com.pat.repo.domain.Evenement> eventOpt = evenementsRepository.findByDiscussionId(discussionId);
            if (eventOpt.isPresent()) {
                com.pat.repo.domain.Evenement event = eventOpt.get();
                if (event.getAuthor() != null && event.getAuthor().getUserName() != null) {
                    String discussionTitle = "Discussion - " + (event.getEvenementName() != null ? event.getEvenementName() : "Event");
                    String creatorUserName = event.getAuthor().getUserName();
                    Discussion newDiscussion = createDiscussion(creatorUserName, discussionTitle);
                    
                    // Update the event with the new discussionId
                    event.setDiscussionId(newDiscussion.getId());
                    evenementsRepository.save(event);
                    
                    log.info("Created discussion {} for event {} and updated event", newDiscussion.getId(), event.getEvenementName());
                    discussion = newDiscussion;
                } else {
                    throw new IllegalArgumentException("Cannot create discussion: event author is null or has no userName");
                }
            } else {
                // If no event found, try to find an associated friend group
                List<com.pat.repo.domain.FriendGroup> friendGroups = friendGroupRepository.findByDiscussionId(discussionId);
                if (friendGroups != null && !friendGroups.isEmpty()) {
                    com.pat.repo.domain.FriendGroup group = friendGroups.get(0); // Use the first one found
                    if (group.getOwner() != null && group.getOwner().getUserName() != null) {
                        String discussionTitle = "Discussion - " + (group.getName() != null ? group.getName() : "Friend Group");
                        String creatorUserName = group.getOwner().getUserName();
                        Discussion newDiscussion = createDiscussion(creatorUserName, discussionTitle);
                        
                        // Update the friend group with the new discussionId
                        group.setDiscussionId(newDiscussion.getId());
                        friendGroupRepository.save(group);
                        
                        log.info("Created discussion {} for friend group {} and updated friend group", newDiscussion.getId(), group.getName());
                        discussion = newDiscussion;
                    } else {
                        throw new IllegalArgumentException("Cannot create discussion: friend group owner is null or has no userName");
                    }
                } else {
                    throw new IllegalArgumentException("Discussion not found: " + discussionId + " and no associated event or friend group found");
                }
            }
        }
        
        return discussion.getMessages() != null ? discussion.getMessages() : new java.util.ArrayList<>();
    }

    /**
     * Delete a discussion
     * Only the creator can delete the discussion
     * Also removes the discussionId from all associated events and friend groups
     */
    public boolean deleteDiscussion(String discussionId, String userName) {
        Discussion discussion = discussionRepository.findById(discussionId)
                .orElseThrow(() -> new IllegalArgumentException("Discussion not found: " + discussionId));

        // Only allow deletion if the user is the creator
        if (discussion.getCreatedBy() != null && 
            discussion.getCreatedBy().getUserName() != null &&
            discussion.getCreatedBy().getUserName().equals(userName)) {
            
            // Find all events with this discussionId and remove it
            List<com.pat.repo.domain.Evenement> events = evenementsRepository.findAllByDiscussionId(discussionId);
            if (events != null && !events.isEmpty()) {
                for (com.pat.repo.domain.Evenement event : events) {
                    event.setDiscussionId(null);
                    evenementsRepository.save(event);
                    log.debug("Removed discussionId {} from event {}", discussionId, event.getId());
                }
                log.debug("Updated {} event(s) to remove discussionId {}", events.size(), discussionId);
            }
            
            // Find all friend groups with this discussionId and remove it
            List<com.pat.repo.domain.FriendGroup> friendGroups = friendGroupRepository.findByDiscussionId(discussionId);
            if (friendGroups != null && !friendGroups.isEmpty()) {
                for (com.pat.repo.domain.FriendGroup group : friendGroups) {
                    group.setDiscussionId(null);
                    friendGroupRepository.save(group);
                    log.debug("Removed discussionId {} from friend group {}", discussionId, group.getId());
                }
                log.debug("Updated {} friend group(s) to remove discussionId {}", friendGroups.size(), discussionId);
            }
            
            // Find all user connection logs with this discussionId and remove it
            List<com.pat.repo.domain.UserConnectionLog> connectionLogs = userConnectionLogRepository.findByDiscussionId(discussionId);
            if (connectionLogs != null && !connectionLogs.isEmpty()) {
                for (com.pat.repo.domain.UserConnectionLog logEntry : connectionLogs) {
                    logEntry.setDiscussionId(null);
                    logEntry.setDiscussionTitle(null);
                    userConnectionLogRepository.save(logEntry);
                    log.debug("Removed discussionId {} from user connection log {}", discussionId, logEntry.getId());
                }
                log.debug("Updated {} user connection log(s) to remove discussionId {}", connectionLogs.size(), discussionId);
            }
            
            // Delete the discussion
            discussionRepository.delete(discussion);
            log.debug("Discussion {} deleted by user {}", discussionId, userName);
            return true;
        }

        throw new SecurityException("User not authorized to delete this discussion");
    }

    /**
     * Get or create a discussion
     * If discussionId is provided and exists, return it
     * If discussionId is provided but doesn't exist, create a new one
     * If discussionId is null, create a new one
     */
    public Discussion getOrCreateDiscussion(String discussionId, String createdByUserName, String title) {
        // If discussionId is provided, try to get it
        if (discussionId != null && !discussionId.trim().isEmpty()) {
            Discussion existingDiscussion = discussionRepository.findById(discussionId).orElse(null);
            if (existingDiscussion != null) {
                return existingDiscussion;
            }
            // Discussion doesn't exist, will create a new one below
            log.warn("Discussion {} does not exist, creating new one", discussionId);
        }
        
        // Create a new discussion
        return createDiscussion(createdByUserName, title);
    }

    /**
     * Event query without files, thumbnail, comments, links and participants. Besides their size,
     * files, thumbnail and participants hold member references that each cost one extra Mongo read.
     * Results are partial and must not be saved back.
     */
    private static Query lightEventQuery(Criteria criteria) {
        Query query = new Query(criteria);
        query.fields().exclude("fileUploadeds", "thumbnail", "commentaries", "urlEvents", "members");
        return query;
    }

    /**
     * Get all accessible discussions for a user
     * Validates discussionIds in events and friend groups, creates missing discussions
     * Filters based on user visibility (events and friend groups)
     * Ignores discussions without associated event or friend group (except default/general discussion)
     * OPTIMIZED VERSION: Batch loads discussions to avoid N+1 query problem
     */
    public List<DiscussionItemDTO> getAccessibleDiscussions(Member user) {
        List<DiscussionItemDTO> result = new java.util.ArrayList<>();
        // Track discussion IDs already added to avoid duplicates
        java.util.Set<String> addedDiscussionIds = new java.util.HashSet<>();
        
        // Get user's friend groups for access checking
        List<com.pat.repo.domain.FriendGroup> userFriendGroups = friendGroupRepository.findByMembersContaining(user);
        List<com.pat.repo.domain.FriendGroup> userOwnedGroups = friendGroupRepository.findByOwner(user);
        List<com.pat.repo.domain.FriendGroup> userAuthorizedGroups = friendGroupRepository.findByAuthorizedUsersContaining(user);
        
        // Combine all accessible friend groups
        java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroupsMap = new java.util.HashMap<>();
        for (com.pat.repo.domain.FriendGroup group : userFriendGroups) {
            if (group.getId() != null) {
                accessibleGroupsMap.put(group.getId(), group);
            }
        }
        for (com.pat.repo.domain.FriendGroup group : userOwnedGroups) {
            if (group.getId() != null) {
                accessibleGroupsMap.put(group.getId(), group);
            }
        }
        for (com.pat.repo.domain.FriendGroup group : userAuthorizedGroups) {
            if (group.getId() != null && !accessibleGroupsMap.containsKey(group.getId())) {
                accessibleGroupsMap.put(group.getId(), group);
            }
        }
        
        // Get user's friends for event visibility checking
        List<Friend> friendships = friendRepository.findByUser1OrUser2(user, user);
        java.util.Set<String> friendIds = new java.util.HashSet<>();
        for (Friend friendship : friendships) {
            if (friendship.getUser1() != null && !friendship.getUser1().getId().equals(user.getId())) {
                friendIds.add(friendship.getUser1().getId());
            }
            if (friendship.getUser2() != null && !friendship.getUser2().getId().equals(user.getId())) {
                friendIds.add(friendship.getUser2().getId());
            }
        }
        
        // OPTIMIZATION: Get default discussion FIRST and add immediately (most important)
        // This ensures the default discussion appears instantly
        Discussion defaultDiscussion = getDefaultDiscussion();
        if (defaultDiscussion != null) {
            DiscussionItemDTO defaultItem = createDiscussionItemDTO(
                defaultDiscussion.getId(),
                defaultDiscussion.getTitle() != null ? defaultDiscussion.getTitle() : "Discussion Générale",
                "general",
                defaultDiscussion,
                null,
                null
            );
            result.add(defaultItem);
            addedDiscussionIds.add(defaultDiscussion.getId());
        }
        
        // OPTIMIZATION: Only query events/groups that have discussionId and user can access
        // This reduces the dataset significantly compared to loading everything
        java.util.Set<String> discussionIdsToLoad = new java.util.HashSet<>();
        java.util.Map<String, com.pat.repo.domain.Evenement> eventByDiscussionId = new java.util.HashMap<>();
        java.util.Map<String, com.pat.repo.domain.FriendGroup> groupByDiscussionId = new java.util.HashMap<>();
        
        // One query for the events that have a discussion, without their heavy parts.
        // These events are partial: never pass them to evenementsRepository.save().
        List<com.pat.repo.domain.Evenement> eventsWithDiscussion = mongoTemplate.find(
                lightEventQuery(Criteria.where("discussionId").nin(null, "")),
                com.pat.repo.domain.Evenement.class);

        // The user's own events win when several events share a discussion
        for (com.pat.repo.domain.Evenement event : eventsWithDiscussion) {
            if (!event.getDiscussionId().trim().isEmpty()
                    && event.getAuthor() != null && user.getId().equals(event.getAuthor().getId())) {
                discussionIdsToLoad.add(event.getDiscussionId());
                eventByDiscussionId.put(event.getDiscussionId(), event);
            }
        }
        
        // Then public events and events from friends
        for (com.pat.repo.domain.Evenement event : eventsWithDiscussion) {
            // Skip if already processed or no discussionId
            if (event.getDiscussionId() == null || event.getDiscussionId().trim().isEmpty() 
                || eventByDiscussionId.containsKey(event.getDiscussionId())) {
                continue;
            }
            
            // Check if user can access this event
            if (canUserAccessEvent(event, user, friendIds, accessibleGroupsMap)) {
                discussionIdsToLoad.add(event.getDiscussionId());
                eventByDiscussionId.put(event.getDiscussionId(), event);
            }
        }
        
        // OPTIMIZATION: Query only friend groups user can access (already have these from earlier)
        // Process accessible groups that have discussionId
        for (com.pat.repo.domain.FriendGroup group : accessibleGroupsMap.values()) {
            if (group.getDiscussionId() != null && !group.getDiscussionId().trim().isEmpty()) {
                discussionIdsToLoad.add(group.getDiscussionId());
                groupByDiscussionId.put(group.getDiscussionId(), group);
            }
        }
        
        // OPTIMIZATION: Batch load all discussions at once (single query instead of N queries)
        // Use projection to exclude messages field for better performance (we'll calculate count/date separately)
        java.util.Map<String, Discussion> discussionMap = new java.util.HashMap<>();
        if (!discussionIdsToLoad.isEmpty()) {
            List<String> discussionIdList = new java.util.ArrayList<>(discussionIdsToLoad);
            // Load discussions - messages will be loaded but we'll optimize processing
            List<Discussion> discussions = (List<Discussion>) discussionRepository.findAllById(discussionIdList);
            for (Discussion discussion : discussions) {
                if (discussion != null && discussion.getId() != null) {
                    discussionMap.put(discussion.getId(), discussion);
                }
            }
        }
        
        // Process events - discussions are already loaded
        for (java.util.Map.Entry<String, com.pat.repo.domain.Evenement> entry : eventByDiscussionId.entrySet()) {
            String discussionId = entry.getKey();
            com.pat.repo.domain.Evenement event = entry.getValue();
            
            Discussion discussion = discussionMap.get(discussionId);
            if (discussion == null) {
                // Discussion doesn't exist, create it
                log.warn("Discussion {} for event {} does not exist, creating new one", discussionId, event.getEvenementName());
                String discussionTitle = "Discussion - " + (event.getEvenementName() != null ? event.getEvenementName() : "Event");
                String creatorUserName = event.getAuthor() != null && event.getAuthor().getUserName() != null 
                    ? event.getAuthor().getUserName() 
                    : user.getUserName();
                discussion = createDiscussion(creatorUserName, discussionTitle);
                
                // Update the event with the new discussionId.
                // Targeted $set: the event is partial, saving it would erase its files.
                event.setDiscussionId(discussion.getId());
                mongoTemplate.updateFirst(
                        new Query(Criteria.where("id").is(event.getId())),
                        new Update().set("discussionId", discussion.getId()),
                        com.pat.repo.domain.Evenement.class);
                log.info("Created discussion {} for event {} and updated event", discussion.getId(), event.getEvenementName());
                
                // Add to map for later use
                discussionMap.put(discussion.getId(), discussion);
            }
            
            // Add to result
            DiscussionItemDTO item = createDiscussionItemDTO(
                discussion.getId(),
                "Discussion - " + (event.getEvenementName() != null ? event.getEvenementName() : "Event"),
                "event",
                discussion,
                event,
                null
            );
            result.add(item);
            addedDiscussionIds.add(discussion.getId());
        }
        
        // Process friend groups - discussions are already loaded
        for (java.util.Map.Entry<String, com.pat.repo.domain.FriendGroup> entry : groupByDiscussionId.entrySet()) {
            String discussionId = entry.getKey();
            com.pat.repo.domain.FriendGroup group = entry.getValue();
            
            // Skip if already added (avoid duplicates)
            if (addedDiscussionIds.contains(discussionId)) {
                continue;
            }
            
            Discussion discussion = discussionMap.get(discussionId);
            if (discussion == null) {
                // Discussion doesn't exist, create it
                log.warn("Discussion {} for group {} does not exist, creating new one", discussionId, group.getName());
                String discussionTitle = "Discussion - " + (group.getName() != null ? group.getName() : "Friend Group");
                String creatorUserName = group.getOwner() != null && group.getOwner().getUserName() != null 
                    ? group.getOwner().getUserName() 
                    : user.getUserName();
                discussion = createDiscussion(creatorUserName, discussionTitle);
                
                // Update the group with the new discussionId
                group.setDiscussionId(discussion.getId());
                friendGroupRepository.save(group);
                log.info("Created discussion {} for friend group {} and updated group", discussion.getId(), group.getName());
                
                // Add to map for later use
                discussionMap.put(discussion.getId(), discussion);
            }
            
            // Add to result
            DiscussionItemDTO item = createDiscussionItemDTO(
                discussion.getId(),
                "Discussion - " + (group.getName() != null ? group.getName() : "Friend Group"),
                "friendGroup",
                discussion,
                null,
                group
            );
            result.add(item);
            addedDiscussionIds.add(discussion.getId());
        }
        
        return result;
    }
    
    /**
     * Stream accessible discussions for a user (reactive - sends as soon as available)
     * OPTIMIZED: Sends discussions immediately as found, without loading all data first
     * Uses indexed queries to minimize database load
     * PERFORMANCE: Batch loads discussions and message counts for better efficiency
     */
    public void streamAccessibleDiscussions(Member user, Consumer<java.util.List<DiscussionItemDTO>> onDiscussionBatch) {
        // Track discussion IDs already added to avoid duplicates
        java.util.Set<String> addedDiscussionIds = new java.util.HashSet<>();
        
        // CRITICAL OPTIMIZATION: Send default discussion FIRST and IMMEDIATELY (only if it has messages)
        // Check message count FIRST using aggregation (ultra-fast), then load metadata if needed
        String defaultDiscussionIdToLoad = defaultDiscussionId;
        if (defaultDiscussionIdToLoad == null || defaultDiscussionIdToLoad.isEmpty()) {
            // Fallback: get newest discussion ID
            Query idQuery = new Query();
            idQuery.with(org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "creationDate"));
            idQuery.limit(1);
            idQuery.fields().include("id");
            Discussion idOnly = mongoTemplate.findOne(idQuery, Discussion.class, "discussions");
            if (idOnly != null && idOnly.getId() != null) {
                defaultDiscussionIdToLoad = idOnly.getId();
            }
        }
        
        if (defaultDiscussionIdToLoad != null && !defaultDiscussionIdToLoad.isEmpty()) {
            // Check message count WITHOUT loading messages (ultra-fast aggregation)
            long messageCount = getMessageCountFast(defaultDiscussionIdToLoad);
            if (messageCount > 0) {
                // Only load and send if it has messages
                Discussion defaultDiscussion = getDiscussionFastWithoutMessages(defaultDiscussionIdToLoad);
                if (defaultDiscussion != null) {
                    DiscussionItemDTO defaultItem = createDiscussionItemDTOFast(
                        defaultDiscussion.getId(),
                        defaultDiscussion.getTitle() != null ? defaultDiscussion.getTitle() : "Discussion Générale",
                        "general",
                        defaultDiscussion
                    );
                    defaultItem.setMessageCount(messageCount); // Set the actual count
                    onDiscussionBatch.accept(java.util.Collections.singletonList(defaultItem));
                    addedDiscussionIds.add(defaultDiscussion.getId());
                }
            }
        }
        
        // CRITICAL OPTIMIZATION: Stream discussions as soon as they're found (truly reactive)
        // Send discussions immediately to provide instant feedback
        
        // 1. User's own events — batched Mongo round-trips (stats + metadata per chunk, not per discussion)
        List<com.pat.repo.domain.Evenement> userOwnEvents = evenementsRepository.findByAuthorId(user.getId());
        streamEventDiscussionsInBatches(userOwnEvents, onDiscussionBatch, addedDiscussionIds);
        
        // 2. Public events — same batching
        Query publicQuery = lightEventQuery(Criteria.where("visibility").is("public")
            .and("discussionId").nin(null, ""));
        List<com.pat.repo.domain.Evenement> publicEvents = mongoTemplate.find(publicQuery, com.pat.repo.domain.Evenement.class);
        streamEventDiscussionsInBatches(publicEvents, onDiscussionBatch, addedDiscussionIds);
        
        // 3. Friend / friend-group data
        java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroupsMap = loadAccessibleFriendGroups(user);
        java.util.Set<String> friendIds = loadFriendIds(user);
        
        // 4. Friend events — filter access then batch stream
        if (!friendIds.isEmpty()) {
            java.util.List<String> friendIdList = new java.util.ArrayList<>(friendIds);
            Query friendEventsQuery = lightEventQuery(Criteria.where("authorId").in(friendIdList)
                .and("discussionId").nin(null, ""));
            List<com.pat.repo.domain.Evenement> friendEvents = mongoTemplate.find(friendEventsQuery, com.pat.repo.domain.Evenement.class);
            java.util.List<com.pat.repo.domain.Evenement> accessibleFriendEvents = new java.util.ArrayList<>();
            for (com.pat.repo.domain.Evenement event : friendEvents) {
                String discussionId = event.getDiscussionId();
                if (discussionId != null && !discussionId.trim().isEmpty()
                    && !addedDiscussionIds.contains(discussionId)
                    && canUserAccessEvent(event, user, friendIds, accessibleGroupsMap)) {
                    accessibleFriendEvents.add(event);
                }
            }
            streamEventDiscussionsInBatches(accessibleFriendEvents, onDiscussionBatch, addedDiscussionIds);
        }
        
        // 5. Friend group discussions — batched
        streamGroupDiscussionsInBatches(new java.util.ArrayList<>(accessibleGroupsMap.values()), onDiscussionBatch, addedDiscussionIds);
    }

    private static final int STREAM_DISCUSSIONS_BATCH_SIZE = 400;

    private void streamEventDiscussionsInBatches(List<com.pat.repo.domain.Evenement> events,
                                                  Consumer<java.util.List<DiscussionItemDTO>> onDiscussionBatch,
                                                  java.util.Set<String> addedDiscussionIds) {
        if (events == null || events.isEmpty()) {
            return;
        }
        for (int i = 0; i < events.size(); i += STREAM_DISCUSSIONS_BATCH_SIZE) {
            int end = Math.min(i + STREAM_DISCUSSIONS_BATCH_SIZE, events.size());
            flushEventDiscussionChunk(events.subList(i, end), onDiscussionBatch, addedDiscussionIds);
        }
    }

    private void flushEventDiscussionChunk(List<com.pat.repo.domain.Evenement> eventsChunk,
                                          Consumer<java.util.List<DiscussionItemDTO>> onDiscussionBatch,
                                          java.util.Set<String> addedDiscussionIds) {
        if (eventsChunk == null || eventsChunk.isEmpty()) {
            return;
        }
        java.util.LinkedHashSet<String> idOrder = new java.util.LinkedHashSet<>();
        for (com.pat.repo.domain.Evenement event : eventsChunk) {
            String did = event.getDiscussionId();
            if (did != null && !did.trim().isEmpty() && !addedDiscussionIds.contains(did)) {
                idOrder.add(did);
            }
        }
        if (idOrder.isEmpty()) {
            return;
        }
        java.util.Map<String, MessageStats> statsMap = batchGetMessageStats(new java.util.HashSet<>(idOrder));
        java.util.Set<String> toLoad = new java.util.HashSet<>();
        for (String id : idOrder) {
            MessageStats ms = statsMap.get(id);
            if (ms != null && ms.count > 0) {
                toLoad.add(id);
            }
        }
        if (toLoad.isEmpty()) {
            return;
        }
        java.util.Map<String, Discussion> discMap = batchGetDiscussionsWithoutMessages(toLoad);
        java.util.List<DiscussionItemDTO> batchOut = new java.util.ArrayList<>();
        for (com.pat.repo.domain.Evenement event : eventsChunk) {
            String discussionId = event.getDiscussionId();
            if (discussionId == null || discussionId.trim().isEmpty() || addedDiscussionIds.contains(discussionId)) {
                continue;
            }
            MessageStats ms = statsMap.get(discussionId);
            if (ms == null || ms.count == 0) {
                continue;
            }
            Discussion discussion = discMap.get(discussionId);
            if (discussion == null) {
                continue;
            }
            DiscussionItemDTO item = createDiscussionItemDTOFast(
                discussion.getId(),
                "Discussion - " + (event.getEvenementName() != null ? event.getEvenementName() : "Event"),
                "event",
                discussion
            );
            item.setEvent(event);
            item.setMessageCount(ms.count);
            item.setLastMessageDate(ms.lastMessageDate);
            batchOut.add(item);
            addedDiscussionIds.add(discussion.getId());
        }
        if (!batchOut.isEmpty()) {
            onDiscussionBatch.accept(batchOut);
        }
    }

    private void streamGroupDiscussionsInBatches(List<com.pat.repo.domain.FriendGroup> groups,
                                                   Consumer<java.util.List<DiscussionItemDTO>> onDiscussionBatch,
                                                   java.util.Set<String> addedDiscussionIds) {
        if (groups == null || groups.isEmpty()) {
            return;
        }
        for (int i = 0; i < groups.size(); i += STREAM_DISCUSSIONS_BATCH_SIZE) {
            int end = Math.min(i + STREAM_DISCUSSIONS_BATCH_SIZE, groups.size());
            flushGroupDiscussionChunk(groups.subList(i, end), onDiscussionBatch, addedDiscussionIds);
        }
    }

    private void flushGroupDiscussionChunk(List<com.pat.repo.domain.FriendGroup> groupsChunk,
                                          Consumer<java.util.List<DiscussionItemDTO>> onDiscussionBatch,
                                          java.util.Set<String> addedDiscussionIds) {
        if (groupsChunk == null || groupsChunk.isEmpty()) {
            return;
        }
        java.util.LinkedHashSet<String> idOrder = new java.util.LinkedHashSet<>();
        for (com.pat.repo.domain.FriendGroup group : groupsChunk) {
            String did = group.getDiscussionId();
            if (did != null && !did.trim().isEmpty() && !addedDiscussionIds.contains(did)) {
                idOrder.add(did);
            }
        }
        if (idOrder.isEmpty()) {
            return;
        }
        java.util.Map<String, MessageStats> statsMap = batchGetMessageStats(new java.util.HashSet<>(idOrder));
        java.util.Set<String> toLoad = new java.util.HashSet<>();
        for (String id : idOrder) {
            MessageStats ms = statsMap.get(id);
            if (ms != null && ms.count > 0) {
                toLoad.add(id);
            }
        }
        if (toLoad.isEmpty()) {
            return;
        }
        java.util.Map<String, Discussion> discMap = batchGetDiscussionsWithoutMessages(toLoad);
        java.util.List<DiscussionItemDTO> batchOut = new java.util.ArrayList<>();
        for (com.pat.repo.domain.FriendGroup group : groupsChunk) {
            String discussionId = group.getDiscussionId();
            if (discussionId == null || discussionId.trim().isEmpty() || addedDiscussionIds.contains(discussionId)) {
                continue;
            }
            MessageStats ms = statsMap.get(discussionId);
            if (ms == null || ms.count == 0) {
                continue;
            }
            Discussion discussion = discMap.get(discussionId);
            if (discussion == null) {
                continue;
            }
            DiscussionItemDTO item = createDiscussionItemDTOFast(
                discussion.getId(),
                "Discussion - " + (group.getName() != null ? group.getName() : "Friend Group"),
                "friendGroup",
                discussion
            );
            item.setFriendGroup(group);
            item.setMessageCount(ms.count);
            item.setLastMessageDate(ms.lastMessageDate);
            batchOut.add(item);
            addedDiscussionIds.add(discussion.getId());
        }
        if (!batchOut.isEmpty()) {
            onDiscussionBatch.accept(batchOut);
        }
    }
    
    /**
     * Load accessible friend groups for a user (helper method)
     */
    private java.util.Map<String, com.pat.repo.domain.FriendGroup> loadAccessibleFriendGroups(Member user) {
        java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroupsMap = new java.util.HashMap<>();
        
        List<com.pat.repo.domain.FriendGroup> userFriendGroups = friendGroupRepository.findByMembersContaining(user);
        List<com.pat.repo.domain.FriendGroup> userOwnedGroups = friendGroupRepository.findByOwner(user);
        List<com.pat.repo.domain.FriendGroup> userAuthorizedGroups = friendGroupRepository.findByAuthorizedUsersContaining(user);
        
        for (com.pat.repo.domain.FriendGroup group : userFriendGroups) {
            if (group.getId() != null) {
                accessibleGroupsMap.put(group.getId(), group);
            }
        }
        for (com.pat.repo.domain.FriendGroup group : userOwnedGroups) {
            if (group.getId() != null) {
                accessibleGroupsMap.put(group.getId(), group);
            }
        }
        for (com.pat.repo.domain.FriendGroup group : userAuthorizedGroups) {
            if (group.getId() != null && !accessibleGroupsMap.containsKey(group.getId())) {
                accessibleGroupsMap.put(group.getId(), group);
            }
        }
        
        return accessibleGroupsMap;
    }
    
    /**
     * Load friend IDs for a user (helper method)
     */
    private java.util.Set<String> loadFriendIds(Member user) {
        java.util.Set<String> friendIds = new java.util.HashSet<>();
        List<Friend> friendships = friendRepository.findByUser1OrUser2(user, user);
        for (Friend friendship : friendships) {
            if (friendship.getUser1() != null && !friendship.getUser1().getId().equals(user.getId())) {
                friendIds.add(friendship.getUser1().getId());
            }
            if (friendship.getUser2() != null && !friendship.getUser2().getId().equals(user.getId())) {
                friendIds.add(friendship.getUser2().getId());
            }
        }
        return friendIds;
    }
    
    /**
     * Stream user's own events immediately (optimized with index on authorId)
     */
    private void streamUserOwnEvents(Member user, Consumer<java.util.List<DiscussionItemDTO>> onDiscussion, java.util.Set<String> addedDiscussionIds) {
        List<com.pat.repo.domain.Evenement> userOwnEvents = evenementsRepository.findByAuthorId(user.getId());
        for (com.pat.repo.domain.Evenement event : userOwnEvents) {
            if (event.getDiscussionId() != null && !event.getDiscussionId().trim().isEmpty() 
                && !addedDiscussionIds.contains(event.getDiscussionId())) {
                processAndStreamEventDiscussion(event, user, onDiscussion, addedDiscussionIds);
            }
        }
    }
    
    /**
     * Stream public events with discussionId (optimized query for public visibility)
     * Uses MongoTemplate to query public events with discussionId exists (uses indexes)
     */
    private void streamPublicEventsWithDiscussion(Member user, Consumer<java.util.List<DiscussionItemDTO>> onDiscussion, java.util.Set<String> addedDiscussionIds) {
        // Use MongoTemplate to query public events with discussionId exists (uses visibility index)
        Query query = new Query();
        query.addCriteria(Criteria.where("visibility").is("public")
            .and("discussionId").exists(true).ne(null).ne(""));
        
        List<com.pat.repo.domain.Evenement> publicEvents = mongoTemplate.find(query, com.pat.repo.domain.Evenement.class);
        
        for (com.pat.repo.domain.Evenement event : publicEvents) {
            if (event.getDiscussionId() != null && !event.getDiscussionId().trim().isEmpty() 
                && !addedDiscussionIds.contains(event.getDiscussionId())) {
                processAndStreamEventDiscussion(event, user, onDiscussion, addedDiscussionIds);
            }
        }
    }
    
    /**
     * Stream events from friends (processes friend author IDs efficiently)
     */
    private void streamFriendEvents(Member user, java.util.Set<String> friendIds, 
                                   java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroupsMap,
                                   Consumer<java.util.List<DiscussionItemDTO>> onDiscussion, java.util.Set<String> addedDiscussionIds) {
        if (friendIds.isEmpty()) {
            return; // No friends, skip
        }
        
        // Query events by friend author IDs (uses authorId index)
        // Note: This is a limitation - we need to query for each friend separately
        // But this is still better than findAll() if there are fewer friends than total events
        java.util.Set<String> processedDiscussionIds = new java.util.HashSet<>();
        for (String friendId : friendIds) {
            List<com.pat.repo.domain.Evenement> friendEvents = evenementsRepository.findByAuthorId(friendId);
            for (com.pat.repo.domain.Evenement event : friendEvents) {
                if (event.getDiscussionId() != null && !event.getDiscussionId().trim().isEmpty() 
                    && !addedDiscussionIds.contains(event.getDiscussionId())
                    && !processedDiscussionIds.contains(event.getDiscussionId())) {
                    
                    // Check if user can access this event (friends visibility or group visibility)
                    if (canUserAccessEvent(event, user, friendIds, accessibleGroupsMap)) {
                        processAndStreamEventDiscussion(event, user, onDiscussion, addedDiscussionIds);
                        processedDiscussionIds.add(event.getDiscussionId());
                    }
                }
            }
        }
        
        // Note: Events with friendGroup visibility are already accessible via accessibleGroupsMap
        // They will be handled when we process friend group discussions
    }
    
    /**
     * Stream friend group discussions immediately
     */
    private void streamFriendGroupDiscussions(java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroupsMap,
                                             Member user, Consumer<java.util.List<DiscussionItemDTO>> onDiscussion, 
                                             java.util.Set<String> addedDiscussionIds) {
        for (com.pat.repo.domain.FriendGroup group : accessibleGroupsMap.values()) {
            if (group.getDiscussionId() != null && !group.getDiscussionId().trim().isEmpty() 
                && !addedDiscussionIds.contains(group.getDiscussionId())) {
                processAndStreamGroupDiscussion(group, user, onDiscussion, addedDiscussionIds);
            }
        }
    }
    
    /**
     * Process and stream a single event discussion (helper method)
     * OPTIMIZED: Only sends discussions that have messages (NOT empty)
     */
    private void processAndStreamEventDiscussion(com.pat.repo.domain.Evenement event, Member user,
                                                Consumer<java.util.List<DiscussionItemDTO>> onDiscussion, 
                                                java.util.Set<String> addedDiscussionIds) {
        String discussionId = event.getDiscussionId();
        if (discussionId == null || discussionId.trim().isEmpty()) {
            return; // No discussion ID, skip
        }
        
        // OPTIMIZATION: Check message count FIRST using aggregation (ultra-fast, no message loading)
        long messageCount = getMessageCountFast(discussionId);
        if (messageCount == 0) {
            return; // Skip empty discussions - user doesn't want them displayed
        }
        
        // Only load discussion metadata if it has messages
        Discussion discussion = getDiscussionFastWithoutMessages(discussionId);
        if (discussion == null) {
            // Discussion doesn't exist but has messages? This shouldn't happen, but skip anyway
            return;
        }
        
        // Get last message date (optional - don't block if it fails)
        Date lastMessageDate = null;
        try {
            lastMessageDate = getLastMessageDateFast(discussionId);
        } catch (Exception e) {
            log.debug("Could not get last message date for discussion {}: {}", discussionId, e.getMessage());
        }
        
        // OPTIMIZATION: Use fast DTO creation (doesn't process messages)
        DiscussionItemDTO item = createDiscussionItemDTOFast(
            discussion.getId(),
            "Discussion - " + (event.getEvenementName() != null ? event.getEvenementName() : "Event"),
            "event",
            discussion
        );
        item.setEvent(event);
        item.setMessageCount(messageCount); // Set the actual count from aggregation
        item.setLastMessageDate(lastMessageDate); // Set last message date if available
        onDiscussion.accept(java.util.Collections.singletonList(item));
        addedDiscussionIds.add(discussion.getId());
    }
    
    /**
     * Process and stream a single friend group discussion (helper method)
     * OPTIMIZED: Only sends discussions that have messages (NOT empty)
     */
    private void processAndStreamGroupDiscussion(com.pat.repo.domain.FriendGroup group, Member user,
                                                Consumer<java.util.List<DiscussionItemDTO>> onDiscussion, 
                                                java.util.Set<String> addedDiscussionIds) {
        String discussionId = group.getDiscussionId();
        if (discussionId == null || discussionId.trim().isEmpty()) {
            return; // No discussion ID, skip
        }
        
        // OPTIMIZATION: Check message count FIRST using aggregation (ultra-fast, no message loading)
        long messageCount = getMessageCountFast(discussionId);
        if (messageCount == 0) {
            return; // Skip empty discussions - user doesn't want them displayed
        }
        
        // Only load discussion metadata if it has messages
        Discussion discussion = getDiscussionFastWithoutMessages(discussionId);
        if (discussion == null) {
            // Discussion doesn't exist but has messages? This shouldn't happen, but skip anyway
            return;
        }
        
        // Get last message date (optional - don't block if it fails)
        Date lastMessageDate = null;
        try {
            lastMessageDate = getLastMessageDateFast(discussionId);
        } catch (Exception e) {
            log.debug("Could not get last message date for discussion {}: {}", discussionId, e.getMessage());
        }
        
        // OPTIMIZATION: Use fast DTO creation (doesn't process messages)
        DiscussionItemDTO item = createDiscussionItemDTOFast(
            discussion.getId(),
            "Discussion - " + (group.getName() != null ? group.getName() : "Friend Group"),
            "friendGroup",
            discussion
        );
        item.setFriendGroup(group);
        item.setMessageCount(messageCount); // Set the actual count from aggregation
        item.setLastMessageDate(lastMessageDate); // Set last message date if available
        onDiscussion.accept(java.util.Collections.singletonList(item));
        addedDiscussionIds.add(discussion.getId());
    }
    
    /**
     * Helper method to create DiscussionItemDTO with optimized message count and date calculation
     * OPTIMIZED: Only processes messages if they exist, avoids unnecessary iterations
     */
    private DiscussionItemDTO createDiscussionItemDTO(
            String discussionId,
            String title,
            String type,
            Discussion discussion,
            com.pat.repo.domain.Evenement event,
            com.pat.repo.domain.FriendGroup friendGroup) {
        
        DiscussionItemDTO item = new DiscussionItemDTO(discussionId, title, type, discussion);
        
        if (event != null) {
            item.setEvent(event);
        }
        if (friendGroup != null) {
            item.setFriendGroup(friendGroup);
        }
        
        // OPTIMIZATION: Calculate message count and last message date efficiently
        // Only process if messages exist and are loaded
        java.util.List<DiscussionMessage> messages = discussion.getMessages();
        if (messages != null && !messages.isEmpty()) {
            item.setMessageCount((long) messages.size());
            
            // Find last message date efficiently (single pass, skip null dates)
            Date lastMessageDate = null;
            for (DiscussionMessage message : messages) {
                Date msgDate = message.getDateTime();
                if (msgDate != null) {
                    if (lastMessageDate == null || msgDate.after(lastMessageDate)) {
                        lastMessageDate = msgDate;
                    }
                }
            }
            item.setLastMessageDate(lastMessageDate);
        } else {
            item.setMessageCount(0L);
            item.setLastMessageDate(null);
        }
        
        return item;
    }
    
    /**
     * Check if user can access an event based on visibility rules
     * Creators (authors) can always see their own events regardless of visibility
     * Public events are accessible to everyone (even without user authentication)
     */
    private boolean canUserAccessEvent(com.pat.repo.domain.Evenement event, Member user, 
                                      java.util.Set<String> friendIds, 
                                      java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroups) {
        if (event == null) {
            return false;
        }
        
        String visibility = event.getVisibility();
        
        // Public events are accessible to everyone (even if user is null)
        if (visibility == null || "public".equals(visibility)) {
            return true;
        }
        
        // For non-public events, user must be provided
        if (user == null) {
            return false;
        }
        
        // Creators (authors) can always see their own events
        if (event.getAuthor() != null && event.getAuthor().getId() != null 
            && event.getAuthor().getId().equals(user.getId())) {
            return true;
        }
        
        // Private events: only author can see (already handled above)
        if ("private".equals(visibility)) {
            return false;
        }
        
        // Friends visibility: author must be a friend
        if ("friends".equals(visibility)) {
            if (event.getAuthor() == null || event.getAuthor().getId() == null) {
                return false;
            }
            return friendIds.contains(event.getAuthor().getId());
        }
        
        // Friend group visibility: user must be in the friend group (as member, owner, or authorized)
        if (event.getFriendGroupId() != null && !event.getFriendGroupId().trim().isEmpty()) {
            // First check if already in accessible groups map
            if (accessibleGroups.containsKey(event.getFriendGroupId())) {
                return true;
            }
            // If not in map, directly check the group to ensure we check members and authorizedUsers
            java.util.Optional<com.pat.repo.domain.FriendGroup> groupOpt = friendGroupRepository.findById(event.getFriendGroupId());
            if (groupOpt.isPresent()) {
                com.pat.repo.domain.FriendGroup group = groupOpt.get();
                // Check if user is owner
                if (group.getOwner() != null && group.getOwner().getId() != null && user != null
                    && group.getOwner().getId().equals(user.getId())) {
                    return true;
                }
                // Check if user is a member
                if (group.getMembers() != null && user != null) {
                    for (Member member : group.getMembers()) {
                        if (member != null && member.getId() != null && member.getId().equals(user.getId())) {
                            return true;
                        }
                    }
                }
                // Check if user is authorized
                if (group.getAuthorizedUsers() != null && user != null) {
                    for (Member authorizedUser : group.getAuthorizedUsers()) {
                        if (authorizedUser != null && authorizedUser.getId() != null && authorizedUser.getId().equals(user.getId())) {
                            return true;
                        }
                    }
                }
            }
            return false;
        }
        
        // If visibility matches a friend group name (backward compatibility)
        // Check if any of the accessible groups have this name
        if (visibility != null && !"public".equals(visibility) && !"private".equals(visibility) && !"friends".equals(visibility)) {
            for (com.pat.repo.domain.FriendGroup group : accessibleGroups.values()) {
                if (group.getName() != null && group.getName().equals(visibility)) {
                    // User already has access to this group (it's in accessibleGroups)
                    return true;
                }
            }
        }
        
        return false;
    }
    
    /**
     * Check if a user can access an event by ID (for detail view / direct link).
     * Used by the event details API to enforce visibility before returning the event.
     * 
     * @param eventId Event ID
     * @param userId Current user ID (from auth), or null if not authenticated
     * @return true if the user can see the event, false otherwise
     */
    public boolean canUserAccessEventForDetail(String eventId, String userId) {
        if (eventId == null || eventId.trim().isEmpty()) {
            return false;
        }
        com.pat.repo.domain.Evenement event = mongoTemplate.findOne(
                lightEventQuery(Criteria.where("id").is(eventId)), com.pat.repo.domain.Evenement.class);
        if (event == null) {
            return false;
        }
        String visibility = event.getVisibility();
        // Public (or null) events are visible to everyone
        if (visibility == null || "public".equals(visibility)) {
            return true;
        }
        // Non-public events require an authenticated user
        if (userId == null || userId.trim().isEmpty()) {
            return false;
        }
        java.util.Optional<Member> userOpt = membersRepository.findById(userId);
        Member user = userOpt.orElse(null);
        if (user == null) {
            return false;
        }
        java.util.Set<String> friendIds = loadFriendIds(user);
        java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroups = loadAccessibleFriendGroups(user);
        if (canUserAccessEvent(event, user, friendIds, accessibleGroups)) {
            return true;
        }
        // Also check friendGroupIds (list) - user may have access via any of the groups
        if (event.getFriendGroupIds() != null) {
            for (String gid : event.getFriendGroupIds()) {
                if (gid != null && accessibleGroups.containsKey(gid)) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Access to a discussion follows the linked event or friend group.
     * The general discussion is open to every authenticated member.
     * A standalone discussion is limited to its creator.
     */
    public boolean canUserAccessDiscussion(String discussionId, Member user) {
        if (discussionId == null || discussionId.trim().isEmpty() || user == null || user.getId() == null) {
            return false;
        }
        String id = discussionId.trim();
        Discussion discussion = discussionRepository.findById(id).orElse(null);
        if (discussion == null) {
            return false;
        }

        Discussion defaultDiscussion = getDefaultDiscussion();
        if (defaultDiscussion != null && id.equals(defaultDiscussion.getId())) {
            return true;
        }

        java.util.Set<String> friendIds = loadFriendIds(user);
        java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroups = loadAccessibleFriendGroups(user);

        List<com.pat.repo.domain.Evenement> events = evenementsRepository.findAllByDiscussionId(id);
        if (events != null) {
            for (com.pat.repo.domain.Evenement event : events) {
                if (canUserAccessEvent(event, user, friendIds, accessibleGroups)) {
                    return true;
                }
                if (event.getFriendGroupIds() != null) {
                    for (String gid : event.getFriendGroupIds()) {
                        if (gid != null && accessibleGroups.containsKey(gid)) {
                            return true;
                        }
                    }
                }
            }
        }

        List<com.pat.repo.domain.FriendGroup> groups = friendGroupRepository.findByDiscussionId(id);
        if (groups != null) {
            for (com.pat.repo.domain.FriendGroup group : groups) {
                if (canUserAccessFriendGroup(group, user)) {
                    return true;
                }
            }
        }

        boolean linked = (events != null && !events.isEmpty()) || (groups != null && !groups.isEmpty());
        if (!linked && discussion.getCreatedBy() != null && user.getId().equals(discussion.getCreatedBy().getId())) {
            return true;
        }
        return false;
    }
    
    /**
     * Check if user can access a friend group
     * User can access if they are owner, member, or authorized user
     */
    private boolean canUserAccessFriendGroup(com.pat.repo.domain.FriendGroup group, Member user) {
        if (group == null || user == null) {
            return false;
        }
        
        // Check if user is owner
        if (group.getOwner() != null && group.getOwner().getId() != null 
            && group.getOwner().getId().equals(user.getId())) {
            return true;
        }
        
        // Check if user is a member
        if (group.getMembers() != null) {
            for (Member member : group.getMembers()) {
                if (member != null && member.getId() != null && member.getId().equals(user.getId())) {
                    return true;
                }
            }
        }
        
        // Check if user is authorized
        if (group.getAuthorizedUsers() != null) {
            for (Member authorizedUser : group.getAuthorizedUsers()) {
                if (authorizedUser != null && authorizedUser.getId() != null 
                    && authorizedUser.getId().equals(user.getId())) {
                    return true;
                }
            }
        }
        
        return false;
    }
    
    /**
     * Get discussion statistics for all users
     * Returns a list showing for each user: how many discussions they can see and why
     * Fully optimized version that pre-loads ALL data and processes in-memory
     * @param userId Optional filter to get statistics for a specific user only (null = all users)
     */
    public List<DiscussionStatisticsDTO> getDiscussionStatisticsForAllUsers(String userId) {
        List<DiscussionStatisticsDTO> result = new java.util.ArrayList<>();
        
        // Get all users or filter by userId if provided
        List<Member> allUsers;
        if (userId != null && !userId.trim().isEmpty()) {
            java.util.Optional<Member> userOpt = membersRepository.findById(userId);
            if (userOpt.isPresent()) {
                allUsers = java.util.Collections.singletonList(userOpt.get());
            } else {
                return result;
            }
        } else {
            allUsers = membersRepository.findAll();
        }
        
        // Pre-load ALL data once - this is the key optimization
        List<Discussion> allDiscussions = discussionRepository.findAll();
        List<com.pat.repo.domain.Evenement> allEvents = evenementsRepository.findAll();
        List<com.pat.repo.domain.FriendGroup> allFriendGroups = friendGroupRepository.findAll();
        List<Friend> allFriendships = friendRepository.findAll(); // Load all friendships at once
        
        // Build comprehensive maps for O(1) lookups
        java.util.Map<String, Discussion> discussionMap = new java.util.HashMap<>();
        for (Discussion d : allDiscussions) {
            if (d.getId() != null) {
                discussionMap.put(d.getId(), d);
            }
        }
        
        // Map: discussionId -> event
        java.util.Map<String, com.pat.repo.domain.Evenement> eventByDiscussionIdMap = new java.util.HashMap<>();
        // Map: eventId -> event
        java.util.Map<String, com.pat.repo.domain.Evenement> eventByIdMap = new java.util.HashMap<>();
        for (com.pat.repo.domain.Evenement e : allEvents) {
            if (e.getId() != null) {
                eventByIdMap.put(e.getId(), e);
            }
            if (e.getDiscussionId() != null) {
                eventByDiscussionIdMap.put(e.getDiscussionId(), e);
            }
        }
        
        // Map: discussionId -> friendGroup
        java.util.Map<String, com.pat.repo.domain.FriendGroup> friendGroupByDiscussionIdMap = new java.util.HashMap<>();
        // Map: groupId -> friendGroup
        java.util.Map<String, com.pat.repo.domain.FriendGroup> friendGroupByIdMap = new java.util.HashMap<>();
        for (com.pat.repo.domain.FriendGroup g : allFriendGroups) {
            if (g.getId() != null) {
                friendGroupByIdMap.put(g.getId(), g);
            }
            if (g.getDiscussionId() != null) {
                friendGroupByDiscussionIdMap.put(g.getDiscussionId(), g);
            }
        }
        
        // Build user -> friends map (bidirectional)
        java.util.Map<String, java.util.Set<String>> userFriendsMap = new java.util.HashMap<>();
        for (Member user : allUsers) {
            if (user != null && user.getId() != null) {
                userFriendsMap.put(user.getId(), new java.util.HashSet<>());
            }
        }
        for (Friend friendship : allFriendships) {
            if (friendship.getUser1() != null && friendship.getUser2() != null) {
                String id1 = friendship.getUser1().getId();
                String id2 = friendship.getUser2().getId();
                if (id1 != null && id2 != null) {
                    userFriendsMap.computeIfAbsent(id1, k -> new java.util.HashSet<>()).add(id2);
                    userFriendsMap.computeIfAbsent(id2, k -> new java.util.HashSet<>()).add(id1);
                }
            }
        }
        
        // Build user -> accessible groups map (member, owner, authorized)
        java.util.Map<String, java.util.Map<String, com.pat.repo.domain.FriendGroup>> userAccessibleGroupsMap = new java.util.HashMap<>();
        for (Member user : allUsers) {
            if (user != null && user.getId() != null) {
                userAccessibleGroupsMap.put(user.getId(), new java.util.HashMap<>());
            }
        }
        // Process all groups once and build reverse indexes
        for (com.pat.repo.domain.FriendGroup group : allFriendGroups) {
            if (group.getId() == null) continue;
            
            // Check owner
            if (group.getOwner() != null && group.getOwner().getId() != null) {
                userAccessibleGroupsMap.computeIfAbsent(group.getOwner().getId(), k -> new java.util.HashMap<>())
                    .put(group.getId(), group);
            }
            
            // Check members
            if (group.getMembers() != null) {
                for (Member member : group.getMembers()) {
                    if (member != null && member.getId() != null) {
                        userAccessibleGroupsMap.computeIfAbsent(member.getId(), k -> new java.util.HashMap<>())
                            .put(group.getId(), group);
                    }
                }
            }
            
            // Check authorized users
            if (group.getAuthorizedUsers() != null) {
                for (Member authorized : group.getAuthorizedUsers()) {
                    if (authorized != null && authorized.getId() != null) {
                        userAccessibleGroupsMap.computeIfAbsent(authorized.getId(), k -> new java.util.HashMap<>())
                            .put(group.getId(), group);
                    }
                }
            }
        }
        
        // Get default discussion once
        Discussion defaultDiscussion = getDefaultDiscussion();
        
        // Process each user using pre-loaded data (NO database queries in loop)
        for (Member user : allUsers) {
            if (user == null || user.getId() == null) {
                continue;
            }
            
            String userIdStr = user.getId();
            java.util.Set<String> friendIds = userFriendsMap.getOrDefault(userIdStr, new java.util.HashSet<>());
            java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroups = userAccessibleGroupsMap.getOrDefault(userIdStr, new java.util.HashMap<>());
            
            // Build accessible discussions in-memory
            java.util.Set<String> addedDiscussionIds = new java.util.HashSet<>();
            List<DiscussionStatisticsDTO.DiscussionAccessInfo> accessInfoList = new java.util.ArrayList<>();
            
            // Add default discussion
            if (defaultDiscussion != null && defaultDiscussion.getId() != null) {
                DiscussionStatisticsDTO.DiscussionAccessInfo defaultInfo = new DiscussionStatisticsDTO.DiscussionAccessInfo(
                    defaultDiscussion.getId(),
                    defaultDiscussion.getTitle() != null ? defaultDiscussion.getTitle() : "Discussion Générale",
                    "general",
                    java.util.Arrays.asList("general")
                );
                accessInfoList.add(defaultInfo);
                addedDiscussionIds.add(defaultDiscussion.getId());
            }
            
            // Process events
            for (com.pat.repo.domain.Evenement event : allEvents) {
                if (event.getDiscussionId() == null || event.getDiscussionId().trim().isEmpty()) {
                    continue;
                }
                
                // Check access using pre-loaded data
                if (!canUserAccessEventOptimized(event, user, friendIds, accessibleGroups)) {
                    continue;
                }
                
                String discussionId = event.getDiscussionId();
                Discussion discussion = discussionMap.get(discussionId);
                if (discussion == null) {
                    // Discussion doesn't exist - skip for statistics (don't create here)
                    continue;
                }
                
                if (addedDiscussionIds.contains(discussionId)) {
                    continue;
                }
                
                List<String> accessReasons = determineAccessReasonsOptimized(
                    discussion, event, null, user, friendIds, accessibleGroups, null);
                
                DiscussionStatisticsDTO.DiscussionAccessInfo accessInfo = new DiscussionStatisticsDTO.DiscussionAccessInfo(
                    discussionId,
                    "Discussion - " + (event.getEvenementName() != null ? event.getEvenementName() : "Event"),
                    "event",
                    accessReasons
                );
                accessInfo.setEventName(event.getEvenementName());
                accessInfoList.add(accessInfo);
                addedDiscussionIds.add(discussionId);
            }
            
            // Process friend groups
            for (com.pat.repo.domain.FriendGroup group : allFriendGroups) {
                if (group.getDiscussionId() == null || group.getDiscussionId().trim().isEmpty()) {
                    continue;
                }
                
                // Check access using pre-loaded data
                if (!canUserAccessFriendGroupOptimized(group, user)) {
                    continue;
                }
                
                String discussionId = group.getDiscussionId();
                Discussion discussion = discussionMap.get(discussionId);
                if (discussion == null) {
                    // Discussion doesn't exist - skip for statistics
                    continue;
                }
                
                if (addedDiscussionIds.contains(discussionId)) {
                    continue;
                }
                
                List<String> accessReasons = determineAccessReasonsOptimized(
                    discussion, null, group, user, friendIds, accessibleGroups, group.getName());
                
                DiscussionStatisticsDTO.DiscussionAccessInfo accessInfo = new DiscussionStatisticsDTO.DiscussionAccessInfo(
                    discussionId,
                    "Discussion - " + (group.getName() != null ? group.getName() : "Friend Group"),
                    "friendGroup",
                    accessReasons
                );
                accessInfo.setFriendGroupName(group.getName());
                accessInfoList.add(accessInfo);
                addedDiscussionIds.add(discussionId);
            }
            
            DiscussionStatisticsDTO stats = new DiscussionStatisticsDTO(
                user.getId(),
                user.getUserName() != null ? user.getUserName() : "Unknown",
                user.getFirstName() != null ? user.getFirstName() : "",
                user.getLastName() != null ? user.getLastName() : "",
                (long) accessInfoList.size(),
                accessInfoList
            );
            
            result.add(stats);
        }
        
        // Sort by username
        result.sort((a, b) -> {
            String nameA = a.getUserName() != null ? a.getUserName() : "";
            String nameB = b.getUserName() != null ? b.getUserName() : "";
            return nameA.compareToIgnoreCase(nameB);
        });
        
        return result;
    }
    
    /**
     * Optimized version of canUserAccessEvent that uses pre-loaded data
     */
    private boolean canUserAccessEventOptimized(com.pat.repo.domain.Evenement event, Member user,
            java.util.Set<String> friendIds, java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroups) {
        if (event == null || user == null) {
            return false;
        }
        
        // Public events are accessible to everyone
        String visibility = event.getVisibility();
        if (visibility == null || "public".equals(visibility)) {
            return true;
        }
        
        // Creators can always see their own events
        if (event.getAuthor() != null && event.getAuthor().getId() != null 
            && event.getAuthor().getId().equals(user.getId())) {
            return true;
        }
        
        // Private events: only author can see (already handled above)
        if ("private".equals(visibility)) {
            return false;
        }
        
        // Friends visibility: author must be a friend
        if ("friends".equals(visibility)) {
            if (event.getAuthor() != null && event.getAuthor().getId() != null) {
                return friendIds.contains(event.getAuthor().getId());
            }
            return false;
        }
        
        // Friend group visibility: user must be in the friend group
        if (event.getFriendGroupId() != null && !event.getFriendGroupId().trim().isEmpty()) {
            return accessibleGroups.containsKey(event.getFriendGroupId());
        }
        
        // If visibility matches a friend group name (backward compatibility)
        if (visibility != null && !"public".equals(visibility) && !"private".equals(visibility) && !"friends".equals(visibility)) {
            return accessibleGroups.values().stream()
                .anyMatch(g -> g.getName() != null && g.getName().equals(visibility));
        }
        
        return false;
    }
    
    /**
     * Optimized version of canUserAccessFriendGroup that uses pre-loaded data
     */
    private boolean canUserAccessFriendGroupOptimized(com.pat.repo.domain.FriendGroup group, Member user) {
        if (group == null || user == null) {
            return false;
        }
        
        // Check if user is owner
        if (group.getOwner() != null && group.getOwner().getId() != null 
            && group.getOwner().getId().equals(user.getId())) {
            return true;
        }
        
        // Check if user is a member
        if (group.getMembers() != null) {
            for (Member member : group.getMembers()) {
                if (member != null && member.getId() != null && member.getId().equals(user.getId())) {
                    return true;
                }
            }
        }
        
        // Check if user is authorized
        if (group.getAuthorizedUsers() != null) {
            for (Member authorizedUser : group.getAuthorizedUsers()) {
                if (authorizedUser != null && authorizedUser.getId() != null 
                    && authorizedUser.getId().equals(user.getId())) {
                    return true;
                }
            }
        }
        
        return false;
    }
    
    /**
     * Optimized version of determineAccessReasons that uses pre-loaded data
     */
    private List<String> determineAccessReasonsOptimized(
            Discussion discussion,
            com.pat.repo.domain.Evenement event,
            com.pat.repo.domain.FriendGroup friendGroup,
            Member user,
            java.util.Set<String> friendIds,
            java.util.Map<String, com.pat.repo.domain.FriendGroup> accessibleGroups,
            String groupName) {
        List<String> reasons = new java.util.ArrayList<>();
        
        // Check if user is creator
        if (discussion.getCreatedBy() != null && discussion.getCreatedBy().getId() != null 
            && discussion.getCreatedBy().getId().equals(user.getId())) {
            reasons.add("creator");
        }
        
        if (event != null) {
            // Check if user is event author
            if (event.getAuthor() != null && event.getAuthor().getId() != null 
                && event.getAuthor().getId().equals(user.getId())) {
                reasons.add("event_owner");
            }
            
            // Check visibility
            String visibility = event.getVisibility();
            if (visibility == null || "public".equals(visibility)) {
                reasons.add("public");
            } else if ("friends".equals(visibility)) {
                if (event.getAuthor() != null && event.getAuthor().getId() != null 
                    && friendIds.contains(event.getAuthor().getId())) {
                    reasons.add("friend_of_author");
                }
            } else if (event.getFriendGroupId() != null && !event.getFriendGroupId().trim().isEmpty()) {
                com.pat.repo.domain.FriendGroup group = accessibleGroups.get(event.getFriendGroupId());
                if (group != null) {
                    String gName = group.getName() != null ? group.getName() : "Unknown Group";
                    if (group.getOwner() != null && group.getOwner().getId() != null 
                        && group.getOwner().getId().equals(user.getId())) {
                        reasons.add("group_owner:" + gName);
                    } else if (group.getMembers() != null && group.getMembers().stream()
                        .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                        reasons.add("group_member:" + gName);
                    } else if (group.getAuthorizedUsers() != null && group.getAuthorizedUsers().stream()
                        .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                        reasons.add("group_authorized:" + gName);
                    }
                }
            }
        } else if (friendGroup != null) {
            String gName = groupName != null ? groupName : (friendGroup.getName() != null ? friendGroup.getName() : "Unknown Group");
            if (friendGroup.getOwner() != null && friendGroup.getOwner().getId() != null 
                && friendGroup.getOwner().getId().equals(user.getId())) {
                reasons.add("group_owner:" + gName);
            }
            if (friendGroup.getMembers() != null && friendGroup.getMembers().stream()
                .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                reasons.add("group_member:" + gName);
            }
            if (friendGroup.getAuthorizedUsers() != null && friendGroup.getAuthorizedUsers().stream()
                .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                reasons.add("group_authorized:" + gName);
            }
        } else {
            // General discussion
            reasons.add("general");
        }
        
        return reasons;
    }
    
    /**
     * Determine why a user can access a specific discussion
     */
    private List<String> determineAccessReasons(DiscussionItemDTO item, Member user) {
        List<String> reasons = new java.util.ArrayList<>();
        
        if (item.getDiscussion() != null && item.getDiscussion().getCreatedBy() != null) {
            if (item.getDiscussion().getCreatedBy().getId() != null && 
                item.getDiscussion().getCreatedBy().getId().equals(user.getId())) {
                reasons.add("creator");
            }
        }
        
        if ("general".equals(item.getType())) {
            reasons.add("general");
        } else if ("event".equals(item.getType()) && item.getEvent() != null) {
            com.pat.repo.domain.Evenement event = item.getEvent();
            
            // Check if user is event author
            if (event.getAuthor() != null && event.getAuthor().getId() != null 
                && event.getAuthor().getId().equals(user.getId())) {
                reasons.add("event_owner");
            }
            
            // Check visibility
            String visibility = event.getVisibility();
            if (visibility == null || "public".equals(visibility)) {
                reasons.add("public");
            } else if ("private".equals(visibility)) {
                // Already handled by event_owner check above
            } else if ("friends".equals(visibility)) {
                // Check if author is a friend
                List<Friend> friendships = friendRepository.findByUser1OrUser2(user, user);
                java.util.Set<String> friendIds = new java.util.HashSet<>();
                for (Friend friendship : friendships) {
                    if (friendship.getUser1() != null && !friendship.getUser1().getId().equals(user.getId())) {
                        friendIds.add(friendship.getUser1().getId());
                    }
                    if (friendship.getUser2() != null && !friendship.getUser2().getId().equals(user.getId())) {
                        friendIds.add(friendship.getUser2().getId());
                    }
                }
                if (event.getAuthor() != null && event.getAuthor().getId() != null 
                    && friendIds.contains(event.getAuthor().getId())) {
                    reasons.add("friend_of_author");
                }
            } else if (event.getFriendGroupId() != null && !event.getFriendGroupId().trim().isEmpty()) {
                // Check if user is in the friend group
                java.util.Optional<com.pat.repo.domain.FriendGroup> groupOpt = friendGroupRepository.findById(event.getFriendGroupId());
                if (groupOpt.isPresent()) {
                    com.pat.repo.domain.FriendGroup group = groupOpt.get();
                    String groupName = group.getName() != null ? group.getName() : "Unknown Group";
                    if (canUserAccessFriendGroup(group, user)) {
                        if (group.getOwner() != null && group.getOwner().getId() != null 
                            && group.getOwner().getId().equals(user.getId())) {
                            reasons.add("group_owner:" + groupName);
                        } else if (group.getMembers() != null && group.getMembers().stream()
                            .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                            reasons.add("group_member:" + groupName);
                        } else if (group.getAuthorizedUsers() != null && group.getAuthorizedUsers().stream()
                            .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                            reasons.add("group_authorized:" + groupName);
                        }
                    }
                }
            }
        } else if ("friendGroup".equals(item.getType()) && item.getFriendGroup() != null) {
            com.pat.repo.domain.FriendGroup group = item.getFriendGroup();
            String groupName = group.getName() != null ? group.getName() : "Unknown Group";
            
            if (group.getOwner() != null && group.getOwner().getId() != null 
                && group.getOwner().getId().equals(user.getId())) {
                reasons.add("group_owner:" + groupName);
            }
            
            if (group.getMembers() != null && group.getMembers().stream()
                .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                reasons.add("group_member:" + groupName);
            }
            
            if (group.getAuthorizedUsers() != null && group.getAuthorizedUsers().stream()
                .anyMatch(m -> m != null && m.getId() != null && m.getId().equals(user.getId()))) {
                reasons.add("group_authorized:" + groupName);
            }
        }
        
        return reasons;
    }
}

