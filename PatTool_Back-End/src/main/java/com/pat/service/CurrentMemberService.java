package com.pat.service;

import com.pat.repo.MembersRepository;
import com.pat.repo.domain.Member;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * Resolves the Mongo member that belongs to the current Keycloak JWT.
 * Client-supplied identifiers such as the {@code user-id} header must not override this.
 */
@Service
public class CurrentMemberService {

    private final MembersRepository membersRepository;

    public CurrentMemberService(MembersRepository membersRepository) {
        this.membersRepository = membersRepository;
    }

    public Member currentMember() {
        return memberFrom(SecurityContextHolder.getContext().getAuthentication());
    }

    public String currentMemberId() {
        Member member = currentMember();
        return member != null && StringUtils.hasText(member.getId()) ? member.getId().trim() : null;
    }

    public Member memberFrom(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof Jwt jwt)) {
            return null;
        }
        String keycloakId = jwt.getSubject();
        if (StringUtils.hasText(keycloakId)) {
            Member byKeycloak = membersRepository.findByKeycloakId(keycloakId);
            if (byKeycloak != null) {
                return byKeycloak;
            }
        }
        String username = jwt.getClaimAsString("preferred_username");
        if (StringUtils.hasText(username)) {
            return membersRepository.findByUserName(username);
        }
        return null;
    }

    public boolean hasAdminRole() {
        return hasAdminRole(SecurityContextHolder.getContext().getAuthentication());
    }

    public boolean hasAdminRole(Authentication authentication) {
        if (authentication == null) {
            return false;
        }
        return authentication.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .anyMatch(authority -> authority.equalsIgnoreCase("ROLE_Admin")
                        || authority.equalsIgnoreCase("ROLE_admin"));
    }
}
