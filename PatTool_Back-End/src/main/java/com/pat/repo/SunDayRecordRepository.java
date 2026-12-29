package com.pat.repo;

import com.pat.repo.domain.SunDayRecord;
import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;
import java.util.Optional;

public interface SunDayRecordRepository extends MongoRepository<SunDayRecord, String> {

    Optional<SunDayRecord> findByPositionKeyAndLocalDate(String positionKey, String localDate);

    List<SunDayRecord> findByPositionKeyOrderByLocalDateAsc(String positionKey);
}
