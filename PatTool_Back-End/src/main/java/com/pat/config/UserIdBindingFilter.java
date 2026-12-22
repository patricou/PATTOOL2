package com.pat.config;

import com.pat.repo.domain.Member;
import com.pat.service.CurrentMemberService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;

/**
 * Binds the {@code user-id} header to the authenticated member.
 * A logged-in caller cannot act as another member by sending a different id.
 */
@Component
@Order(Ordered.LOWEST_PRECEDENCE - 20)
public class UserIdBindingFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(UserIdBindingFilter.class);
    private static final String USER_ID_HEADER = "user-id";

    private final CurrentMemberService currentMemberService;

    public UserIdBindingFilter(CurrentMemberService currentMemberService) {
        this.currentMemberService = currentMemberService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof Jwt)) {
            filterChain.doFilter(request, response);
            return;
        }

        Member member = currentMemberService.memberFrom(authentication);
        String path = request.getRequestURI() != null ? request.getRequestURI() : "";
        boolean registration = path.endsWith("/api/memb/user") || path.endsWith("/memb/user");

        if (member == null || !StringUtils.hasText(member.getId())) {
            if (registration) {
                filterChain.doFilter(request, response);
                return;
            }
            String claimed = request.getHeader(USER_ID_HEADER);
            if (StringUtils.hasText(claimed)) {
                log.warn("Rejected user-id header: authenticated JWT has no matching member");
                response.sendError(HttpStatus.FORBIDDEN.value());
                return;
            }
            filterChain.doFilter(request, response);
            return;
        }

        String memberId = member.getId().trim();
        String claimed = request.getHeader(USER_ID_HEADER);
        if (StringUtils.hasText(claimed) && !memberId.equals(claimed.trim())) {
            log.warn("Rejected mismatched user-id header for member {}", memberId);
            response.sendError(HttpStatus.FORBIDDEN.value());
            return;
        }

        filterChain.doFilter(new BoundUserIdRequest(request, memberId), response);
    }

    private static final class BoundUserIdRequest extends HttpServletRequestWrapper {
        private final String memberId;

        private BoundUserIdRequest(HttpServletRequest request, String memberId) {
            super(request);
            this.memberId = memberId;
        }

        @Override
        public String getHeader(String name) {
            if (USER_ID_HEADER.equalsIgnoreCase(name)) {
                return memberId;
            }
            return super.getHeader(name);
        }

        @Override
        public Enumeration<String> getHeaders(String name) {
            if (USER_ID_HEADER.equalsIgnoreCase(name)) {
                return Collections.enumeration(List.of(memberId));
            }
            return super.getHeaders(name);
        }
    }
}
