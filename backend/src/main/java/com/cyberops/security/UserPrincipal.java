package com.cyberops.security;

import com.cyberops.model.UserRole;
import lombok.AllArgsConstructor;
import lombok.Getter;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

import java.util.Collection;
import java.util.List;

@Getter
@AllArgsConstructor
public class UserPrincipal implements UserDetails {

    private final Long id;
    private final String email;
    private final String name;
    private final UserRole role;
    private final boolean enabled;

    public UserPrincipal(Long id, String email, String name) {
        this(id, email, name, UserRole.USER, true);
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        UserRole effective = role != null ? role : UserRole.USER;
        return List.of(new SimpleGrantedAuthority("ROLE_" + effective.name()));
    }

    @Override
    public String getPassword() {
        return null;
    }

    @Override
    public String getUsername() {
        return email;
    }

    @Override
    public boolean isAccountNonExpired() {
        return true;
    }

    @Override
    public boolean isAccountNonLocked() {
        return true;
    }

    @Override
    public boolean isCredentialsNonExpired() {
        return true;
    }

    @Override
    public boolean isEnabled() {
        return enabled;
    }
}
