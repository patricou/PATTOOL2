package com.pat.repo;

import com.pat.repo.domain.Member;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.repository.PagingAndSortingRepository;
import org.springframework.data.rest.core.annotation.RepositoryRestResource;

/**
 * Created by patricou on 4/20/2017.
 */
@RepositoryRestResource(exported = false)
public interface MembersRepository  extends PagingAndSortingRepository<Member, String>, MongoRepository<Member,String>  {

    Member findByUserName(String userName);
    
    Member findByAddressEmail(String addressEmail);
    
    Member findByKeycloakId(String keycloakId);

    /** Same lookup, but tolerates duplicate members instead of throwing. */
    java.util.Optional<Member> findFirstByKeycloakId(String keycloakId);
}
