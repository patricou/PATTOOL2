package com.pat.repo;

import com.pat.repo.domain.Note;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.mongodb.repository.Query;

import java.util.List;
import java.util.Optional;

public interface NoteRepository extends MongoRepository<Note, String>, NoteRepositoryCustom {

    List<Note> findByOwnerMemberIdOrderByCreatedAtDesc(String ownerMemberId);

    Optional<Note> findByIdAndOwnerMemberId(String id, String ownerMemberId);

    /** Id + lien seulement : le texte et les photos base64 ne servent pas à l’agenda. */
    @Query(value = "{ 'evenementId': { $in: ?0 } }", fields = "{ 'evenementId': 1 }")
    List<Note> findByEvenementIdIn(List<String> evenementIds);

    @Query(value = "{ 'calendarAppointmentId': { $in: ?0 } }", fields = "{ 'calendarAppointmentId': 1 }")
    List<Note> findByCalendarAppointmentIdIn(List<String> calendarAppointmentIds);

    Optional<Note> findFirstByEvenementId(String evenementId);

    Optional<Note> findFirstByCalendarAppointmentId(String calendarAppointmentId);

    List<Note> findByTodoListIdIn(List<String> todoListIds);
}
