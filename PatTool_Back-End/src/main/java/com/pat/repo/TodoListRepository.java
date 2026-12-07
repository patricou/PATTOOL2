package com.pat.repo;

import com.pat.repo.domain.TodoList;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.mongodb.repository.Query;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface TodoListRepository extends MongoRepository<TodoList, String>,
        TodoListRepositoryCustom {

    List<TodoList> findByOwnerMemberIdOrderByCreatedAtDesc(String ownerMemberId);

    Optional<TodoList> findByIdAndOwnerMemberId(String id, String ownerMemberId);

    Optional<TodoList> findFirstByCalendarAppointmentId(String calendarAppointmentId);

    Optional<TodoList> findFirstByEvenementId(String evenementId);

    /** Id + lien seulement : les couvertures base64 et les tâches ne servent pas à l’agenda. */
    @Query(value = "{ 'calendarAppointmentId': { $in: ?0 } }", fields = "{ 'calendarAppointmentId': 1 }")
    List<TodoList> findByCalendarAppointmentIdIn(Collection<String> calendarAppointmentIds);

    @Query(value = "{ 'evenementId': { $in: ?0 } }", fields = "{ 'evenementId': 1 }")
    List<TodoList> findByEvenementIdIn(Collection<String> evenementIds);
}
