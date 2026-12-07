package com.pat.controller;

import com.pat.controller.dto.CalendarAppointmentRequest;
import com.pat.controller.dto.CalendarEntryDTO;
import com.pat.controller.dto.CalendarReminderMailResult;
import com.pat.controller.dto.CalendarVisibilityPreviewRequest;
import com.pat.controller.dto.CalendarVisibilityRecipientDTO;
import com.pat.repo.CalendarAppointmentRepository;
import com.pat.repo.EvenementsRepository;
import com.pat.repo.NoteRepository;
import com.pat.repo.TodoListRepository;
import com.pat.repo.domain.CalendarAppointment;
import com.pat.repo.domain.Evenement;
import com.pat.repo.domain.FileUploaded;
import com.pat.repo.domain.Member;
import com.pat.repo.domain.Note;
import com.pat.repo.domain.TodoList;
import com.pat.service.CalendarAppointmentReminderMailService;
import com.pat.service.DiscussionService;
import com.pat.util.MemberReferenceIds;
import jakarta.validation.Valid;
import org.bson.Document;
import org.bson.types.ObjectId;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

@RestController
@RequestMapping("/api/calendar")
public class CalendarRestController {

    private static final long MAX_RANGE_MS = TimeUnit.DAYS.toMillis(370);

    @Autowired
    private CalendarAppointmentRepository calendarAppointmentRepository;

    @Autowired
    private EvenementsRepository evenementsRepository;

    @Autowired
    private TodoListRepository todoListRepository;

    @Autowired
    private NoteRepository noteRepository;

    @Autowired
    private CalendarAppointmentReminderMailService calendarAppointmentReminderMailService;

    @Autowired
    private DiscussionService discussionService;

    @Autowired
    private MongoTemplate mongoTemplate;

    @GetMapping("/entries")
    public ResponseEntity<List<CalendarEntryDTO>> entries(
            @RequestParam("from") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Date from,
            @RequestParam("to") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Date to,
            @RequestHeader(value = "user-id", required = false) String userId,
            Authentication authentication) {

        if (from == null || to == null || from.after(to) || (to.getTime() - from.getTime()) > MAX_RANGE_MS) {
            return ResponseEntity.badRequest().build();
        }

        boolean loggedIn = authentication != null
                && authentication.isAuthenticated()
                && !(authentication instanceof AnonymousAuthenticationToken);

        /*
         * Activités : même logique d’accès que la liste / stream (EvenementsRepositoryImpl.buildAccessCriteria).
         * Sans JWT valide, ignorer tout user-id client : sinon un visiteur pourrait usurper un id et voir
         * amis / groupes / propres activités d’un autre membre.
         */
        String effectiveUserIdForEvents = loggedIn && StringUtils.hasText(userId) ? userId : null;

        List<CalendarEntryDTO> out = new ArrayList<>();

        String appointmentAccessUserId = null;
        if (loggedIn && StringUtils.hasText(userId)) {
            appointmentAccessUserId = userId;
        }

        final boolean loadAppointments = appointmentAccessUserId != null || !loggedIn;
        final String appointmentAccessUserIdFinal = appointmentAccessUserId;

        CompletableFuture<List<Evenement>> eventsFuture = CompletableFuture.supplyAsync(() ->
                evenementsRepository.findAccessibleOverlappingRange(from, to, effectiveUserIdForEvents));

        CompletableFuture<List<CalendarAppointment>> appointmentsFuture = loadAppointments
                ? CompletableFuture.supplyAsync(() ->
                        calendarAppointmentRepository.findAccessibleOverlappingRange(from, to, appointmentAccessUserIdFinal))
                : CompletableFuture.completedFuture(List.of());

        CompletableFuture<Map<String, String>> eventTodosFuture = eventsFuture.thenCompose(events -> {
            List<String> eventIds = events.stream().map(Evenement::getId).filter(StringUtils::hasText).distinct().toList();
            if (eventIds.isEmpty()) {
                return CompletableFuture.completedFuture(new HashMap<String, String>());
            }
            return CompletableFuture.supplyAsync(() -> {
                Map<String, String> map = new HashMap<>();
                for (TodoList tl : todoListRepository.findByEvenementIdIn(eventIds)) {
                    if (tl != null && StringUtils.hasText(tl.getEvenementId()) && StringUtils.hasText(tl.getId())) {
                        map.putIfAbsent(tl.getEvenementId(), tl.getId());
                    }
                }
                return map;
            });
        });

        CompletableFuture<Map<String, String>> appointmentTodosFuture = appointmentsFuture.thenCompose(appointments -> {
            if (!loadAppointments) {
                return CompletableFuture.completedFuture(new HashMap<String, String>());
            }
            List<String> appointmentIds = appointments.stream()
                    .map(CalendarAppointment::getId)
                    .filter(StringUtils::hasText)
                    .distinct()
                    .toList();
            if (appointmentIds.isEmpty()) {
                return CompletableFuture.completedFuture(new HashMap<String, String>());
            }
            return CompletableFuture.supplyAsync(() -> {
                Map<String, String> map = new HashMap<>();
                for (TodoList tl : todoListRepository.findByCalendarAppointmentIdIn(appointmentIds)) {
                    if (tl != null && StringUtils.hasText(tl.getCalendarAppointmentId())
                            && StringUtils.hasText(tl.getId())) {
                        map.putIfAbsent(tl.getCalendarAppointmentId(), tl.getId());
                    }
                }
                return map;
            });
        });

        CompletableFuture<Map<String, String>> eventNotesFuture = eventsFuture.thenCompose(events -> {
            List<String> eventIds = events.stream().map(Evenement::getId).filter(StringUtils::hasText).distinct().toList();
            if (eventIds.isEmpty()) {
                return CompletableFuture.completedFuture(new HashMap<String, String>());
            }
            return CompletableFuture.supplyAsync(() -> {
                Map<String, String> map = new HashMap<>();
                for (Note n : noteRepository.findByEvenementIdIn(eventIds)) {
                    if (n != null && StringUtils.hasText(n.getEvenementId()) && StringUtils.hasText(n.getId())) {
                        map.putIfAbsent(n.getEvenementId(), n.getId());
                    }
                }
                return map;
            });
        });

        CompletableFuture<Map<String, String>> appointmentNotesFuture = appointmentsFuture.thenCompose(appointments -> {
            if (!loadAppointments) {
                return CompletableFuture.completedFuture(new HashMap<String, String>());
            }
            List<String> appointmentIds = appointments.stream()
                    .map(CalendarAppointment::getId)
                    .filter(StringUtils::hasText)
                    .distinct()
                    .toList();
            if (appointmentIds.isEmpty()) {
                return CompletableFuture.completedFuture(new HashMap<String, String>());
            }
            return CompletableFuture.supplyAsync(() -> {
                Map<String, String> map = new HashMap<>();
                for (Note n : noteRepository.findByCalendarAppointmentIdIn(appointmentIds)) {
                    if (n != null && StringUtils.hasText(n.getCalendarAppointmentId())
                            && StringUtils.hasText(n.getId())) {
                        map.putIfAbsent(n.getCalendarAppointmentId(), n.getId());
                    }
                }
                return map;
            });
        });

        CompletableFuture<Map<String, String>> ownerNamesFuture = eventsFuture.thenCombine(
                appointmentsFuture,
                (evs, appts) -> ownerNames(evs, loadAppointments ? appts : List.of()));

        List<Evenement> events = eventsFuture.join();
        List<CalendarAppointment> appointments = appointmentsFuture.join();
        Map<String, String> eventIdToTodoListId = eventTodosFuture.join();
        Map<String, String> appointmentIdToTodoListId = appointmentTodosFuture.join();
        Map<String, String> eventIdToNoteId = eventNotesFuture.join();
        Map<String, String> appointmentIdToNoteId = appointmentNotesFuture.join();
        Map<String, String> ownerNames = ownerNamesFuture.join();

        for (Evenement ev : events) {
            CalendarEntryDTO row = new CalendarEntryDTO();
            row.setKind(CalendarEntryDTO.KIND_ACTIVITY);
            row.setId(ev.getId());
            row.setTitle(ev.getEvenementName());
            row.setStart(ev.getBeginEventDate());
            row.setEnd(ev.getEndEventDate());
            row.setNotes(StringUtils.hasText(ev.getComments()) ? ev.getComments().trim() : null);
            FileUploaded thumb = ev.getThumbnail();
            if (thumb != null && StringUtils.hasText(thumb.getFieldId())) {
                row.setThumbnailFileId(thumb.getFieldId());
            }
            String authorId = ev.getAuthor() != null ? ev.getAuthor().getId() : null;
            row.setOwnerMemberId(authorId);
            row.setOwnerName(authorId != null ? ownerNames.get(authorId) : null);
            row.setTodoListId(eventIdToTodoListId.get(ev.getId()));
            row.setNoteId(eventIdToNoteId.get(ev.getId()));
            out.add(row);
        }

        if (loadAppointments) {
            for (CalendarAppointment a : appointments) {
                CalendarEntryDTO row = new CalendarEntryDTO();
                row.setKind(CalendarEntryDTO.KIND_APPOINTMENT);
                row.setId(a.getId());
                row.setTitle(a.getTitle());
                row.setStart(a.getStartDate());
                row.setEnd(a.getEndDate());
                row.setNotes(a.getNotes());
                row.setThumbnailFileId(null);
                row.setOwnerMemberId(a.getOwnerMemberId());
                row.setOwnerName(a.getOwnerMemberId() != null ? ownerNames.get(a.getOwnerMemberId()) : null);
                row.setVisibility(a.getVisibility());
                row.setFriendGroupId(a.getFriendGroupId());
                row.setFriendGroupIds(a.getFriendGroupIds());
                row.setTodoListId(appointmentIdToTodoListId.get(a.getId()));
                row.setNoteId(appointmentIdToNoteId.get(a.getId()));
                row.setEvenementId(a.getEvenementId());
                out.add(row);
            }
        }

        out.sort(Comparator.comparing(CalendarEntryDTO::getStart, Comparator.nullsLast(Comparator.naturalOrder()))
                .thenComparing(CalendarEntryDTO::getKind));

        return ResponseEntity.ok(out);
    }

    @GetMapping("/appointments/{id}")
    public ResponseEntity<CalendarEntryDTO> getAppointment(
            @PathVariable String id,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId) || !StringUtils.hasText(id)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        Optional<CalendarAppointment> opt =
                calendarAppointmentRepository.findAccessibleByIdAndMember(id.trim(), userId);
        if (opt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        CalendarAppointment a = opt.get();
        CalendarEntryDTO row = new CalendarEntryDTO();
        row.setKind(CalendarEntryDTO.KIND_APPOINTMENT);
        row.setId(a.getId());
        row.setTitle(a.getTitle());
        row.setStart(a.getStartDate());
        row.setEnd(a.getEndDate());
        row.setNotes(a.getNotes());
        row.setOwnerMemberId(a.getOwnerMemberId());
        Map<String, String> names = ownerNames(List.of(), List.of(a));
        row.setOwnerName(a.getOwnerMemberId() != null ? names.get(a.getOwnerMemberId()) : null);
        row.setVisibility(a.getVisibility());
        row.setFriendGroupId(a.getFriendGroupId());
        row.setFriendGroupIds(a.getFriendGroupIds());
        row.setEvenementId(a.getEvenementId());
        todoListRepository.findFirstByCalendarAppointmentId(a.getId())
                .ifPresent(tl -> row.setTodoListId(tl.getId()));
        noteRepository.findFirstByCalendarAppointmentId(a.getId())
                .ifPresent(n -> row.setNoteId(n.getId()));
        return ResponseEntity.ok(row);
    }

    @PostMapping("/appointments")
    public ResponseEntity<CalendarAppointment> createAppointment(
            @Valid @RequestBody CalendarAppointmentRequest body,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        if (body.getStartDate().after(body.getEndDate())) {
            return ResponseEntity.badRequest().build();
        }
        CalendarAppointment a = new CalendarAppointment();
        a.setOwnerMemberId(userId);
        a.setTitle(body.getTitle().trim());
        a.setNotes(body.getNotes() != null ? body.getNotes().trim() : null);
        a.setStartDate(body.getStartDate());
        a.setEndDate(body.getEndDate());
        a.setCreatedAt(new Date());
        applyAppointmentSharing(a, body);
        if (!applyEvenementLink(a, body.getEvenementId(), userId)) {
            return ResponseEntity.badRequest().build();
        }
        CalendarAppointment saved = calendarAppointmentRepository.save(a);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @PutMapping("/appointments/{id}")
    public ResponseEntity<CalendarAppointment> updateAppointment(
            @PathVariable String id,
            @Valid @RequestBody CalendarAppointmentRequest body,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        if (body.getStartDate().after(body.getEndDate())) {
            return ResponseEntity.badRequest().build();
        }
        Optional<CalendarAppointment> existing = calendarAppointmentRepository.findByIdAndOwnerMemberId(id, userId);
        if (existing.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        CalendarAppointment a = existing.get();
        a.setTitle(body.getTitle().trim());
        a.setNotes(body.getNotes() != null ? body.getNotes().trim() : null);
        a.setStartDate(body.getStartDate());
        a.setEndDate(body.getEndDate());
        applyAppointmentSharing(a, body);
        if (!applyEvenementLink(a, body.getEvenementId(), userId)) {
            return ResponseEntity.badRequest().build();
        }
        return ResponseEntity.ok(calendarAppointmentRepository.save(a));
    }

    /**
     * Sends the same reminder e-mails as the morning job (owner + visibility recipients) for this
     * appointment. Only the owner may trigger it.
     */
    @PostMapping("/appointments/{id}/reminder-mail")
    public ResponseEntity<CalendarReminderMailResult> sendAppointmentReminderMail(
            @PathVariable String id,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        Optional<CalendarAppointment> existing = calendarAppointmentRepository.findByIdAndOwnerMemberId(id, userId);
        if (existing.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        CalendarAppointment fresh = calendarAppointmentRepository.findById(id).orElse(existing.get());
        CalendarReminderMailResult result = calendarAppointmentReminderMailService.sendReminderForAppointment(fresh);
        return ResponseEntity.ok(result);
    }

    /**
     * Who can see this saved appointment (owner + visibility). Owner or any member who may see the appointment
     * (same access as calendar entries) may query.
     */
    @GetMapping("/appointments/{id}/visibility-recipients")
    public ResponseEntity<List<CalendarVisibilityRecipientDTO>> listVisibilityRecipients(
            @PathVariable String id,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        Optional<CalendarAppointment> loaded = calendarAppointmentRepository.findById(id);
        if (loaded.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        boolean owner = calendarAppointmentRepository.findByIdAndOwnerMemberId(id, userId).isPresent();
        if (!owner) {
            if (calendarAppointmentRepository.findAccessibleByIdAndMember(id, userId).isEmpty()) {
                return ResponseEntity.notFound().build();
            }
        }
        return ResponseEntity.ok(calendarAppointmentReminderMailService.listVisibilityRecipients(loaded.get()));
    }

    /**
     * Same as {@link #listVisibilityRecipients} for a new appointment (form not saved yet).
     */
    @PostMapping("/appointments/visibility-recipients-preview")
    public ResponseEntity<List<CalendarVisibilityRecipientDTO>> previewVisibilityRecipients(
            @RequestBody(required = false) CalendarVisibilityPreviewRequest body,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        CalendarAppointment probe = new CalendarAppointment();
        probe.setOwnerMemberId(userId);
        if (body == null) {
            applySharingFields(probe, null, null, null);
        } else {
            applySharingFields(probe, body.getVisibility(), body.getFriendGroupId(), body.getFriendGroupIds());
        }
        return ResponseEntity.ok(calendarAppointmentReminderMailService.listVisibilityRecipients(probe));
    }

    @DeleteMapping("/appointments/{id}")
    public ResponseEntity<Void> deleteAppointment(
            @PathVariable String id,
            @RequestHeader(value = "user-id", required = false) String userId) {
        if (!StringUtils.hasText(userId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        Optional<CalendarAppointment> existing = calendarAppointmentRepository.findByIdAndOwnerMemberId(id, userId);
        if (existing.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        todoListRepository.findFirstByCalendarAppointmentId(id).ifPresent(tl -> {
            tl.setCalendarAppointmentId(null);
            todoListRepository.save(tl);
        });
        calendarAppointmentRepository.delete(existing.get());
        return ResponseEntity.noContent().build();
    }

    private void applyAppointmentSharing(CalendarAppointment entity, CalendarAppointmentRequest body) {
        applySharingFields(entity, body.getVisibility(), body.getFriendGroupId(), body.getFriendGroupIds());
    }

    /**
     * Sets {@link CalendarAppointment#getEvenementId()} when the user may access the target activity.
     *
     * @return {@code false} when a non-empty id is invalid or forbidden
     */
    private boolean applyEvenementLink(CalendarAppointment entity, String evenementIdRaw, String userId) {
        String evId = StringUtils.hasText(evenementIdRaw) ? evenementIdRaw.trim() : null;
        if (evId == null) {
            entity.setEvenementId(null);
            return true;
        }
        if (evenementsRepository.findById(evId).isEmpty()) {
            return false;
        }
        if (!discussionService.canUserAccessEventForDetail(evId, userId)) {
            return false;
        }
        entity.setEvenementId(evId);
        return true;
    }

    private void applySharingFields(CalendarAppointment entity, String visibilityRaw, String friendGroupIdRaw,
            List<String> friendGroupIdsRaw) {
        if (!StringUtils.hasText(visibilityRaw)) {
            entity.setVisibility("private");
        } else {
            entity.setVisibility(visibilityRaw.trim());
        }
        String v = entity.getVisibility();
        if ("public".equals(v) || "private".equals(v) || "friends".equals(v)) {
            entity.setFriendGroupId(null);
            entity.setFriendGroupIds(null);
            return;
        }
        if ("friendGroups".equals(v)) {
            List<String> ids = normalizeIdList(friendGroupIdsRaw);
            if (!ids.isEmpty()) {
                entity.setFriendGroupIds(ids);
                entity.setFriendGroupId(ids.get(0));
            } else if (StringUtils.hasText(friendGroupIdRaw)) {
                String one = friendGroupIdRaw.trim();
                entity.setFriendGroupId(one);
                entity.setFriendGroupIds(List.of(one));
            } else {
                entity.setVisibility("private");
                entity.setFriendGroupId(null);
                entity.setFriendGroupIds(null);
            }
            return;
        }
        if (StringUtils.hasText(friendGroupIdRaw)) {
            entity.setFriendGroupId(friendGroupIdRaw.trim());
        } else {
            entity.setFriendGroupId(null);
        }
        entity.setFriendGroupIds(null);
    }

    /**
     * Prénom et nom, sinon le pseudo. Projection sans l’historique GPS des membres.
     */
    private Map<String, String> ownerNames(List<Evenement> events, List<CalendarAppointment> appointments) {
        Map<String, String> names = new HashMap<>();
        Set<String> wanted = new HashSet<>();
        for (Evenement ev : events) {
            String id = memberId(ev.getAuthor());
            if (StringUtils.hasText(id)) {
                wanted.add(id);
            }
        }
        for (CalendarAppointment appointment : appointments) {
            if (StringUtils.hasText(appointment.getOwnerMemberId())) {
                wanted.add(appointment.getOwnerMemberId().trim());
            }
        }
        if (wanted.isEmpty()) {
            return names;
        }
        List<Object> candidates = new ArrayList<>();
        for (String id : wanted) {
            candidates.add(id);
            if (ObjectId.isValid(id)) {
                try {
                    candidates.add(new ObjectId(id));
                } catch (IllegalArgumentException ignored) {
                    // string form already added
                }
            }
        }
        Query query = new Query(Criteria.where("_id").in(candidates));
        query.fields().include("firstName").include("lastName").include("userName");
        for (Document doc : mongoTemplate.find(query, Document.class, "members")) {
            String id = MemberReferenceIds.extractMemberId(doc.get("_id"));
            if (!StringUtils.hasText(id)) {
                Object raw = doc.get("_id");
                id = raw == null ? null : raw.toString().trim();
            }
            String label = memberLabel(doc);
            if (StringUtils.hasText(id) && label != null) {
                names.put(id, label);
            }
        }
        return names;
    }

    private static String memberLabel(Document doc) {
        if (doc == null) {
            return null;
        }
        String first = doc.get("firstName") == null ? "" : doc.get("firstName").toString().trim();
        String last = doc.get("lastName") == null ? "" : doc.get("lastName").toString().trim();
        String name = (first + " " + last).trim();
        if (!name.isEmpty()) {
            return name;
        }
        Object userName = doc.get("userName");
        return userName != null && StringUtils.hasText(userName.toString()) ? userName.toString().trim() : null;
    }

    private static String memberId(Member member) {
        if (member == null) {
            return null;
        }
        try {
            return StringUtils.hasText(member.getId()) ? member.getId().trim() : null;
        } catch (RuntimeException ex) {
            return null;
        }
    }

    private static List<String> normalizeIdList(List<String> ids) {
        if (ids == null) {
            return List.of();
        }
        return ids.stream()
                .filter(StringUtils::hasText)
                .map(String::trim)
                .distinct()
                .collect(Collectors.toList());
    }
}
